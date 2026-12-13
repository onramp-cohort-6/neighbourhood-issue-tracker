import { Inject, Injectable } from '@nestjs/common';
import { DAILY_REPORT_LIMIT, REPORT_DAY_TIME_ZONE, type ReportQuota } from '@nit/shared';
import { deviceKey } from '../../common/auth/device-id.js';
import { AppError } from '../../common/errors/app-error.js';
import { FixedWindowCounter } from '../../infra/redis/fixed-window-counter.js';
import { reportDay } from './report-day.js';

/** Counters outlive their day by a day, so a request at midnight never sees a lost key. */
const COUNTER_TTL_SECONDS = 2 * 86_400;

/**
 * The daily report limit per device. The day is the calendar day in Lebanon, so the
 * counter key carries the date and the window outlives it; the reset time comes from
 * the date, not from the key's expiry.
 */
@Injectable()
export class ReportLimitService {
  readonly limit = DAILY_REPORT_LIMIT;

  constructor(@Inject(FixedWindowCounter) private readonly counter: FixedWindowCounter) {}

  async quota(deviceId: string, now: Date = new Date()): Promise<ReportQuota> {
    const { day, resetsAt } = reportDay(now, REPORT_DAY_TIME_ZONE);
    const { used } = await this.counter.peek(this.key(deviceId, day));
    return this.toQuota(Math.min(this.limit, used), resetsAt);
  }

  /**
   * Counts one report for this device today. Throws `RATE_LIMITED`, with the time the
   * limit resets, when the device has already used today's limit.
   */
  async consume(deviceId: string, now: Date = new Date()): Promise<ReportQuota> {
    const { day, resetsAt, secondsLeft } = reportDay(now, REPORT_DAY_TIME_ZONE);
    const counted = await this.counter.consume(
      this.key(deviceId, day),
      this.limit,
      COUNTER_TTL_SECONDS,
    );
    if (!counted) {
      throw new AppError('RATE_LIMITED', `Daily report limit of ${this.limit} reached`, {
        limit: this.limit,
        resetsAt: resetsAt.toISOString(),
        retryAfterSeconds: secondsLeft,
      });
    }
    return this.toQuota(counted.used, resetsAt);
  }

  /** Gives back a report counted at `now` whose saving then failed. */
  async release(deviceId: string, now: Date): Promise<void> {
    const { day } = reportDay(now, REPORT_DAY_TIME_ZONE);
    await this.counter.release(this.key(deviceId, day));
  }

  private toQuota(used: number, resetsAt: Date): ReportQuota {
    return {
      limit: this.limit,
      used,
      remaining: this.limit - used,
      resetsAt: resetsAt.toISOString(),
    };
  }

  private key(deviceId: string, day: string): string {
    return `nit:report-limit:${day}:${deviceKey(deviceId)}`;
  }
}
