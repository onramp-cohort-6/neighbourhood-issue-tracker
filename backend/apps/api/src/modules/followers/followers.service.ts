import { createHmac } from 'node:crypto';
import { Inject, Injectable } from '@nestjs/common';
import {
  addFollower,
  confirmFollowerByToken,
  openIssueMunicipality,
  removeFollowerByToken,
  type MainDb,
} from '@nit/db';
import {
  FOLLOWS_PER_DAY,
  FOLLOW_CONFIRMATIONS_PER_ADDRESS_PER_DAY,
  type FollowBody,
} from '@nit/shared';
import { deviceKey } from '../../common/auth/device-id.js';
import { AppError } from '../../common/errors/app-error.js';
import { ENV, type Env } from '../../config/env.js';
import { MAIN_DB } from '../../infra/database/database.module.js';
import { JobQueue } from '../../infra/queue/job-queue.js';
import { FixedWindowCounter } from '../../infra/redis/fixed-window-counter.js';

/**
 * Following an issue by email. Followers live in the main database, next to the reports:
 * like the device behind a report, an address is never sent to a municipality. No method
 * says whether an address follows an issue, or whether it has confirmed.
 *
 * With FOLLOW_CONFIRM_URL set, an address gets nothing but a confirmation email until the
 * link of that email is opened: nobody can sign somebody else up for updates. The
 * confirmation emails themselves are counted per address, whatever the device and the issue.
 */
@Injectable()
export class FollowersService {
  constructor(
    @Inject(MAIN_DB) private readonly db: MainDb,
    @Inject(ENV)
    private readonly env: Pick<Env, 'MEDIA_URL_SECRET' | 'DEVICE_ID_SECRET' | 'FOLLOW_CONFIRM_URL'>,
    @Inject(FixedWindowCounter) private readonly counter: FixedWindowCounter,
    @Inject(JobQueue) private readonly jobs: JobQueue,
  ) {}

  /** Returns whether this deployment asks addresses to confirm: the same for every address. */
  async follow(deviceId: string, issueId: string, body: FollowBody): Promise<boolean> {
    // Counted first: each request may put somebody's address on a mailing list.
    const key = `nit:follow:${deviceKey(deviceId)}`;
    if (!(await this.counter.consume(key, FOLLOWS_PER_DAY, 86_400))) {
      const { secondsLeft } = await this.counter.peek(key);
      throw new AppError('RATE_LIMITED', 'Too many follow requests from this device', {
        limit: FOLLOWS_PER_DAY,
        retryAfterSeconds: Math.max(secondsLeft, 1),
      });
    }
    const municipalityId = await openIssueMunicipality(this.db, issueId);
    if (!municipalityId) throw new AppError('NOT_FOUND', 'No open public issue with this ID');
    const confirmationNeeded = this.env.FOLLOW_CONFIRM_URL !== undefined;
    const follower = await addFollower(
      this.db,
      this.env.MEDIA_URL_SECRET,
      { municipalityId, issueId, ...body },
      !confirmationNeeded,
    );
    // Asked again before confirming: the email goes out again, the first may be lost.
    if (!follower.confirmed && (await this.mayEmail(body.email))) {
      await this.jobs.requestFollowConfirmation(follower.id);
    }
    return confirmationNeeded;
  }

  /**
   * The address to keep with a report that asks to follow its issue. While addresses are
   * asked to confirm, the email this leads to is counted here, like one from the issue page:
   * null once the address had its number for the day.
   */
  async addressForReport(email: string | undefined): Promise<string | null> {
    if (!email) return null;
    if (this.env.FOLLOW_CONFIRM_URL === undefined) return email;
    return (await this.mayEmail(email)) ? email : null;
  }

  confirm(token: string): Promise<void> {
    return confirmFollowerByToken(this.db, token);
  }

  unsubscribe(token: string): Promise<void> {
    return removeFollowerByToken(this.db, token);
  }

  /** Counts one confirmation email to an address; false once it had its number for the day. */
  private async mayEmail(email: string): Promise<boolean> {
    const hash = createHmac('sha256', this.env.DEVICE_ID_SECRET)
      .update(`follow-confirm:${email}`)
      .digest('base64url');
    const key = `nit:follow-confirm:${hash}`;
    return (
      (await this.counter.consume(key, FOLLOW_CONFIRMATIONS_PER_ADDRESS_PER_DAY, 86_400)) !== null
    );
  }
}
