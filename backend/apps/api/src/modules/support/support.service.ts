import { createHash } from 'node:crypto';
import { Inject, Injectable } from '@nestjs/common';
import { TenantDbProvider, addSupportToIssue } from '@nit/db';
import type { SupportResponse } from '@nit/shared';
import { deviceKey } from '../../common/auth/device-id.js';
import { AppError } from '../../common/errors/app-error.js';
import { JobQueue } from '../../infra/queue/job-queue.js';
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

/** Residents support (+1) an open issue, once per device. */
@Injectable()
export class SupportService {
  constructor(
    @Inject(SupportRepository) private readonly repo: SupportRepository,
    @Inject(TenantDbProvider) private readonly tenants: TenantDbProvider,
    @Inject(JobQueue) private readonly jobs: JobQueue,
  ) {}

  async support(deviceId: string, issueId: string): Promise<SupportResponse> {
    const municipalityId = await this.repo.municipalityOf(issueId);
    if (!municipalityId) throw notFound();
    const db = await this.tenants.forMunicipality(municipalityId);
    // A device's report of this issue already counts as its support.
    const reported = await this.repo.reportedBy(deviceKey(deviceId), issueId);
    const { result, upvoteCount } = await db.transaction((tx) =>
      addSupportToIssue(tx, {
        issueId,
        supporter: supporterKey(deviceId, issueId),
        alreadyCounted: reported,
      }),
    );
    if (result === 'missing') throw notFound();
    if (result === 'closed') {
      throw new AppError('INVALID_TRANSITION', 'Only open issues can be supported', {
        reason: 'ISSUE_CLOSED',
      });
    }
    if (result === 'added') await this.jobs.requestIndexSync(municipalityId);
    return { issueId, upvoteCount, added: result === 'added' };
  }
}
