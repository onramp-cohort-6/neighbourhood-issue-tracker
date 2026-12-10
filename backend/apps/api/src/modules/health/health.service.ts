import { Inject, Injectable } from '@nestjs/common';
import { sql, type MainDb } from '@nit/db';
import type { Redis } from 'ioredis';
import { MAIN_DB } from '../../infra/database/database.module.js';
import { REDIS } from '../../infra/redis/redis.module.js';

export type DependencyStatus = 'up' | 'down';

export interface Readiness {
  status: 'ok' | 'degraded';
  checks: { mainDb: DependencyStatus; redis: DependencyStatus };
}

@Injectable()
export class HealthService {
  constructor(
    @Inject(MAIN_DB) private readonly db: MainDb,
    @Inject(REDIS) private readonly redis: Redis,
  ) {}

  async readiness(): Promise<Readiness> {
    const [mainDb, redis] = await Promise.all([
      this.check(() => this.db.execute(sql`select 1`)),
      this.check(() => this.redis.ping()),
    ]);
    return {
      status: mainDb === 'up' && redis === 'up' ? 'ok' : 'degraded',
      checks: { mainDb, redis },
    };
  }

  private async check(probe: () => Promise<unknown>): Promise<DependencyStatus> {
    try {
      await probe();
      return 'up';
    } catch {
      return 'down';
    }
  }
}
