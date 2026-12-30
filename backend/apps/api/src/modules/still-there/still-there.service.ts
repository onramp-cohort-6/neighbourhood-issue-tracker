import { createHash } from 'node:crypto';
import { Inject, Injectable } from '@nestjs/common';
import { TenantDbProvider, answerStillThere, stillThereRow } from '@nit/db';
import {
  STILL_THERE_ANSWER_EVERY_DAYS,
  isOpen,
  toStillThere,
  type StillThereAnswer,
  type StillThereResponse,
} from '@nit/shared';
import { deviceKey } from '../../common/auth/device-id.js';
import { AppError } from '../../common/errors/app-error.js';
import { ENV, type Env } from '../../config/env.js';
import { JobQueue } from '../../infra/queue/job-queue.js';
import { FixedWindowCounter } from '../../infra/redis/fixed-window-counter.js';
import { IssueActionLimitService } from '../devices/issue-action-limit.service.js';
import { SupportRepository } from '../support/support.repository.js';

/**
 * Residents answering "is it still there?" on an open issue. Who answered is kept in
 * Redis only, as a hash of the device and the issue that expires after seven days: it
 * tells a second answer from the first and cannot be turned back into the device.
 */
@Injectable()
export class StillThereService {
  constructor(
    @Inject(SupportRepository) private readonly issues: SupportRepository,
    @Inject(TenantDbProvider) private readonly tenants: TenantDbProvider,
    @Inject(FixedWindowCounter) private readonly counter: FixedWindowCounter,
    @Inject(JobQueue) private readonly jobs: JobQueue,
    @Inject(ENV) private readonly env: Pick<Env, 'STILL_THERE_AFTER_DAYS'>,
    @Inject(IssueActionLimitService) private readonly limits: IssueActionLimitService,
  ) {}

  async answer(
    deviceId: string,
    issueId: string,
    answer: StillThereAnswer,
  ): Promise<StillThereResponse> {
    const municipalityId = await this.issues.municipalityOf(issueId);
    if (!municipalityId) throw new AppError('NOT_FOUND', 'Issue not found');
    const db = await this.tenants.forMunicipality(municipalityId);
    const closed = () =>
      new AppError('INVALID_TRANSITION', 'Only an open issue can be checked', {
        reason: 'ISSUE_CLOSED',
      });
    const before = await stillThereRow(db, issueId);
    if (!before || !isOpen(before.status)) throw closed();

    const who = createHash('sha256')
      .update(`${deviceKey(deviceId)}:${issueId}`)
      .digest('base64url');
    const key = `nit:still-there:${who}`;
    const counted =
      (await this.counter.consume(key, 1, STILL_THERE_ANSWER_EVERY_DAYS * 86_400)) !== null;
    if (counted) {
      // Not counted after all: the device may answer again.
      const undo = async (error: unknown): Promise<never> => {
        await this.counter.release(key);
        throw error;
      };
      const today = await this.limits.consume('still_there', { deviceId, issueId }).catch(undo);
      const result = await db
        .transaction((tx) => answerStillThere(tx, { issueId, answer }))
        .catch(async (error: unknown) => {
          await today.giveBack();
          return undo(error);
        });
      if (result === 'closed' || result === 'missing') {
        await today.giveBack();
        throw closed();
      }
      // The index carries `needsReview`.
      if (result === 'flagged') await this.jobs.requestIndexSync(municipalityId);
    }
    const now = counted ? await stillThereRow(db, issueId) : before;
    return {
      issueId,
      counted,
      stillThere: toStillThere(now ?? before, this.env.STILL_THERE_AFTER_DAYS),
    };
  }
}
