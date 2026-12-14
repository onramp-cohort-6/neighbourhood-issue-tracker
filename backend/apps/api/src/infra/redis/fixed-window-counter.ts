import { Inject, Injectable } from '@nestjs/common';
import type { Redis } from 'ioredis';
import { REDIS } from './redis.token.js';

/** Adds one unless the limit is reached. Returns [count, secondsLeft]; count -1 when full. */
const CONSUME_SCRIPT = `
local used = tonumber(redis.call('GET', KEYS[1]) or '0')
if used >= tonumber(ARGV[1]) then return {-1, redis.call('TTL', KEYS[1])} end
used = redis.call('INCR', KEYS[1])
if used == 1 then redis.call('EXPIRE', KEYS[1], ARGV[2]) end
return {used, redis.call('TTL', KEYS[1])}
`;

const RELEASE_SCRIPT = `
if tonumber(redis.call('GET', KEYS[1]) or '0') > 0 then redis.call('DECR', KEYS[1]) end
return 1
`;

export interface WindowCount {
  /** Count after this call. */
  used: number;
  /** Seconds until the window ends and the count resets. */
  secondsLeft: number;
}

/**
 * Counters that reset after a window, shared by every API instance through Redis.
 * The building block of every limit: reports per day, failed sign-ins per email.
 * Each call is one atomic script, so concurrent requests can never overshoot.
 */
@Injectable()
export class FixedWindowCounter {
  constructor(@Inject(REDIS) private readonly redis: Redis) {}

  /** Counts one, unless `limit` is reached. Returns null when the limit is reached. */
  async consume(key: string, limit: number, windowSeconds: number): Promise<WindowCount | null> {
    const [used, ttl] = (await this.redis.eval(CONSUME_SCRIPT, 1, key, limit, windowSeconds)) as [
      number,
      number,
    ];
    return used < 0 ? null : { used, secondsLeft: Math.max(ttl, 0) };
  }

  /** The current count, without changing it. */
  async peek(key: string): Promise<WindowCount> {
    const results = await this.redis.multi().get(key).ttl(key).exec();
    const used = Number(results?.[0]?.[1] ?? 0);
    const ttl = Number(results?.[1]?.[1] ?? 0);
    return { used, secondsLeft: Math.max(ttl, 0) };
  }

  /** Gives one back, e.g. when the counted action failed. Never goes below zero. */
  async release(key: string): Promise<void> {
    await this.redis.eval(RELEASE_SCRIPT, 1, key);
  }

  async reset(key: string): Promise<void> {
    await this.redis.del(key);
  }
}
