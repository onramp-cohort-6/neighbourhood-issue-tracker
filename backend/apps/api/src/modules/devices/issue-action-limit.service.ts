import { createHmac } from 'node:crypto';
import { Inject, Injectable } from '@nestjs/common';
import { DAILY_STILL_THERE_LIMIT, DAILY_SUPPORT_LIMIT, REPORT_DAY_TIME_ZONE } from '@nit/shared';
import { deviceKey } from '../../common/auth/device-id.js';
import { AppError } from '../../common/errors/app-error.js';
import { ENV, type Env } from '../../config/env.js';
import { FixedWindowCounter } from '../../infra/redis/fixed-window-counter.js';
import { LOOPBACK, networkOf } from './device-issue-limit.service.js';
import { reportDay } from './report-day.js';

/** Counters outlive their day by a day, so a request at midnight never sees a lost key. */
const COUNTER_TTL_SECONDS = 2 * 86_400;

export type IssueAction = 'support' | 'still_there';

const PER_DEVICE: Record<IssueAction, { limit: number; key: string; what: string }> = {
  support: { limit: DAILY_SUPPORT_LIMIT, key: 'support-limit', what: 'support' },
  still_there: { limit: DAILY_STILL_THERE_LIMIT, key: 'still-there-limit', what: 'answer' },
};

export interface CountedAction {
  /** Takes the count back: the action did not happen after all. */
  giveBack(): Promise<void>;
}

/**
 * LIMITS ON WHAT RESIDENTS DO TO ISSUES
 *
 * A device ID costs nothing, so two limits stand between a script and an issue's numbers:
 *
 * - per device and day: how many issues it may support, and how many "is it still
 *   there?" answers it may give. Far above what a resident does; it stops one ID from
 *   walking through every issue.
 * - per network address, issue and day: how many devices may support the same issue.
 *   Without it, the IDs one address can get in an hour could all support one issue and
 *   push it to the top of the municipality's queue. Mobile networks put many phones
 *   behind one address, so the number is not one, and it is a setting.
 *
 * The day is the calendar day in Lebanon, as for the report limit. Only a keyed hash of
 * the address and the issue is kept, in Redis, for two days: the address is never stored
 * or logged. Requests from the machine itself are not counted per address.
 */
@Injectable()
export class IssueActionLimitService {
  constructor(
    @Inject(ENV)
    private readonly env: Pick<Env, 'DEVICE_ID_SECRET' | 'SUPPORTS_PER_ADDRESS_PER_ISSUE_PER_DAY'>,
    @Inject(FixedWindowCounter) private readonly counter: FixedWindowCounter,
  ) {}

  /**
   * Counts one action. Throws `RATE_LIMITED`, with the time the limit resets, when the
   * device or its address has used up the day; nothing stays counted then.
   */
  async consume(
    action: IssueAction,
    who: { deviceId: string; issueId: string; address?: string },
    now: Date = new Date(),
  ): Promise<CountedAction> {
    const { day, resetsAt, secondsLeft } = reportDay(now, REPORT_DAY_TIME_ZONE);
    const refused = (limit: number, message: string) =>
      new AppError('RATE_LIMITED', message, {
        limit,
        resetsAt: resetsAt.toISOString(),
        retryAfterSeconds: secondsLeft,
      });

    const device = PER_DEVICE[action];
    const deviceCounter = `nit:${device.key}:${day}:${deviceKey(who.deviceId)}`;
    if (!(await this.counter.consume(deviceCounter, device.limit, COUNTER_TTL_SECONDS))) {
      throw refused(device.limit, `Daily ${device.what} limit of ${device.limit} reached`);
    }

    const addressCounter = action === 'support' ? this.addressCounter(day, who) : null;
    if (addressCounter) {
      const limit = this.env.SUPPORTS_PER_ADDRESS_PER_ISSUE_PER_DAY;
      if (!(await this.counter.consume(addressCounter, limit, COUNTER_TTL_SECONDS))) {
        await this.counter.release(deviceCounter);
        throw refused(limit, 'Too many supports of this issue from this network address today');
      }
    }

    return {
      giveBack: async () => {
        await this.counter.release(deviceCounter);
        if (addressCounter) await this.counter.release(addressCounter);
      },
    };
  }

  /** Null when the address is not counted: unknown, the machine itself, or the limit is off. */
  private addressCounter(day: string, who: { issueId: string; address?: string }): string | null {
    const limit = this.env.SUPPORTS_PER_ADDRESS_PER_ISSUE_PER_DAY;
    if (limit === 0 || !who.address || LOOPBACK.test(who.address)) return null;
    const hash = createHmac('sha256', this.env.DEVICE_ID_SECRET)
      .update(`support:${networkOf(who.address)}:${who.issueId}`)
      .digest('base64url');
    return `nit:support-address:${day}:${hash}`;
  }
}
