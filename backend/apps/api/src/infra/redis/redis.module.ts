import { Global, Inject, Module, type OnApplicationShutdown } from '@nestjs/common';
import { Redis } from 'ioredis';
import { ENV, type Env } from '../../config/env.js';
import { FixedWindowCounter } from './fixed-window-counter.js';
import { REDIS } from './redis.token.js';

export { REDIS } from './redis.token.js';

/** Shared Redis connection: rate-limit counters and cache. Queues use their own. */
@Global()
@Module({
  providers: [
    {
      provide: REDIS,
      inject: [ENV],
      useFactory: (env: Env): Redis => new Redis(env.REDIS_URL, { maxRetriesPerRequest: 2 }),
    },
    FixedWindowCounter,
  ],
  exports: [REDIS, FixedWindowCounter],
})
export class RedisModule implements OnApplicationShutdown {
  constructor(@Inject(REDIS) private readonly redis: Redis) {}

  async onApplicationShutdown(): Promise<void> {
    await this.redis.quit();
  }
}
