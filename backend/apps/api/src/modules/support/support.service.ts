import { createHash } from 'node:crypto';
import { Inject, Injectable } from '@nestjs/common';
import {
  TenantDbProvider,
  addSupportToIssue,
  removeSupportFromIssue,
  type MunicipalityTx,
} from '@nit/db';
import type { SupportRemoved, SupportResponse } from '@nit/shared';
import { deviceKey } from '../../common/auth/device-id.js';
import { AppError } from '../../common/errors/app-error.js';
import { JobQueue } from '../../infra/queue/job-queue.js';
import { IssueActionLimitService } from '../devices/issue-action-limit.service.js';
import { SupportRepository } from './support.repository.js';

const notFound = () => new AppError('NOT_FOUND', 'Issue not found');

/**
 * Who supported, as the municipality database stores it: a hash of the device and the
 * issue. It tells two supports of one issue apart, but links nothing across issues and
 * cannot be turned back into the device.
 */
function supporterKey(deviceId: string, issueId: string): string {
  return createHash('sha256')
    .update(`${deviceKey(deviceId)}:${issueId}`)
    .digest('base64url');
}

/** Residents support (+1) an open issue, once per device, and can take it back. */
@Injectable()
export class SupportService {
  constructor(
    @Inject(SupportRepository) private readonly repo: SupportRepository,
    @Inject(TenantDbProvider) private readonly tenants: TenantDbProvider,
    @Inject(JobQueue) private readonly jobs: JobQueue,
    @Inject(IssueActionLimitService) private readonly limits: IssueActionLimitService,
  ) {}

  async support(deviceId: string, issueId: string, address?: string): Promise<SupportResponse> {
    // A device's report of this issue already counts as its support.
    const reported = await this.repo.reportedBy(deviceKey(deviceId), issueId);
    const counted = await this.limits.consume('support', { deviceId, issueId, address });
    // Only a support that was added uses up the day: not a repeat, not a refused one.
    const { result, upvoteCount } = await this.change(deviceId, issueId, (tx, supporter) =>
      addSupportToIssue(tx, { issueId, supporter, alreadyCounted: reported }),
    ).catch(async (error: unknown) => {
      await counted.giveBack();
      throw error;
    });
    if (result !== 'added') await counted.giveBack();
    return { issueId, upvoteCount, added: result === 'added' };
  }

  async withdraw(deviceId: string, issueId: string): Promise<SupportRemoved> {
    const { result, upvoteCount } = await this.change(deviceId, issueId, (tx, supporter) =>
      removeSupportFromIssue(tx, { issueId, supporter }),
    );
    return { issueId, upvoteCount, removed: result === 'removed' };
  }

  /** Runs one change in the issue's municipality, and has the index follow it. */
  private async change<R extends string>(
    deviceId: string,
    issueId: string,
    run: (tx: MunicipalityTx, supporter: string) => Promise<{ result: R; upvoteCount: number }>,
  ): Promise<{ result: R; upvoteCount: number }> {
    const municipalityId = await this.repo.municipalityOf(issueId);
    if (!municipalityId) throw notFound();
    const db = await this.tenants.forMunicipality(municipalityId);
    const outcome = await db.transaction((tx) => run(tx, supporterKey(deviceId, issueId)));
    if (outcome.result === 'missing') throw notFound();
    if (outcome.result === 'closed') {
      throw new AppError('INVALID_TRANSITION', 'Support can only change while the issue is open', {
        reason: 'ISSUE_CLOSED',
      });
    }
    if (outcome.result === 'added' || outcome.result === 'removed') {
      await this.jobs.requestIndexSync(municipalityId);
    }
    return outcome;
  }
}
