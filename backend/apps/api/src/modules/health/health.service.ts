import { Inject, Injectable } from '@nestjs/common';
import { sql, type MainDb } from '@nit/db';
import type { Redis } from 'ioredis';
import { MAIN_DB } from '../../infra/database/database.module.js';
import { REDIS } from '../../infra/redis/redis.module.js';
import { PhotoStorage } from '../../infra/storage/photo-storage.js';

/** A health check that hangs is as bad as one that fails. */
const STORAGE_PROBE_TIMEOUT_MS = 2_000;

export type DependencyStatus = 'up' | 'down';

export interface Readiness {
  status: 'ok' | 'degraded';
  checks: { mainDb: DependencyStatus; redis: DependencyStatus; storage: DependencyStatus };
}

@Injectable()
export class HealthService {
  constructor(
    @Inject(MAIN_DB) private readonly db: MainDb,
    @Inject(REDIS) private readonly redis: Redis,
    @Inject(PhotoStorage) private readonly storage: PhotoStorage,
  ) {}

  async readiness(): Promise<Readiness> {
    const [mainDb, redis, storage] = await Promise.all([
      this.check(() => this.db.execute(sql`select 1`)),
      this.check(() => this.redis.ping()),
      // Photo uploads, resolutions and signed photo links all need the bucket.
      this.check(() => this.storage.ping(AbortSignal.timeout(STORAGE_PROBE_TIMEOUT_MS))),
    ]);
    const checks = { mainDb, redis, storage };
    return {
      status: Object.values(checks).every((check) => check === 'up') ? 'ok' : 'degraded',
      checks,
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
