import { Inject, Injectable } from '@nestjs/common';
import { DAILY_REPORT_LIMIT, REPORT_DAY_TIME_ZONE, type ReportQuota } from '@nit/shared';
import type { Redis } from 'ioredis';
import { deviceKey } from '../../common/auth/device-id.js';
import { AppError } from '../../common/errors/app-error.js';
import { REDIS } from '../../infra/redis/redis.module.js';
import { reportDay } from './report-day.js';

/** Counters outlive their day by a day, so a request at midnight never sees a lost key. */
const COUNTER_TTL_SECONDS = 2 * 86_400;

/** Adds one unless the limit is reached. Returns the new count, or -1 when full. */
const CONSUME_SCRIPT = `
local used = tonumber(redis.call('GET', KEYS[1]) or '0')
if used >= tonumber(ARGV[1]) then return -1 end
used = redis.call('INCR', KEYS[1])
if used == 1 then redis.call('EXPIRE', KEYS[1], ARGV[2]) end
return used
`;

/**
 * The daily report limit per device, counted in Redis so every API instance shares it.
 * The report intake calls `consume` before accepting a report.
 */
@Injectable()
export class ReportLimitService {
  readonly limit = DAILY_REPORT_LIMIT;

  constructor(@Inject(REDIS) private readonly redis: Redis) {}

  async quota(deviceId: string, now: Date = new Date()): Promise<ReportQuota> {
    const { day, resetsAt } = reportDay(now, REPORT_DAY_TIME_ZONE);
    const used = Math.min(this.limit, Number((await this.redis.get(this.key(deviceId, day))) ?? 0));
    return {
      limit: this.limit,
      used,
      remaining: this.limit - used,
      resetsAt: resetsAt.toISOString(),
    };
  }

  /**
   * Counts one report for this device today. Throws `RATE_LIMITED`, with the time the
   * limit resets, when the device has already used today's limit.
   */
  async consume(deviceId: string, now: Date = new Date()): Promise<ReportQuota> {
    const { day, resetsAt, secondsLeft } = reportDay(now, REPORT_DAY_TIME_ZONE);
    const used = Number(
      await this.redis.eval(
        CONSUME_SCRIPT,
        1,
        this.key(deviceId, day),
        this.limit,
        COUNTER_TTL_SECONDS,
      ),
    );

    if (used < 0) {
      throw new AppError('RATE_LIMITED', `Daily report limit of ${this.limit} reached`, {
        limit: this.limit,
        resetsAt: resetsAt.toISOString(),
        retryAfterSeconds: secondsLeft,
      });
    }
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
