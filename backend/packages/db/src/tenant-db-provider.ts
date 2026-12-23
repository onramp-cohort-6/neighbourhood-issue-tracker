import { eq } from 'drizzle-orm';
import { LRUCache } from 'lru-cache';
import type { Pool } from 'pg';
import {
  createMunicipalityDb,
  type MainDb,
  type MunicipalityDb,
  type MunicipalityDbHandle,
  type MunicipalityPoolOptions,
  type SecretResolver,
} from './client.js';
import { municipality, type MunicipalityStatus } from './main/schema.js';

/** How long a municipality's status is trusted before it is read again. */
const STATUS_TTL_MS = 30_000;

export class TenantNotFoundError extends Error {
  constructor(readonly municipalityId: string) {
    super(`Municipality "${municipalityId}" is not registered or not available`);
    this.name = 'TenantNotFoundError';
  }
}

export interface TenantDbProviderOptions {
  mainDb: MainDb;
  resolveSecret: SecretResolver;
  /** Max municipality pools kept open in this process; the least recently used closes. */
  maxPools?: number;
  pool?: MunicipalityPoolOptions;
}

/**
 * Hands out a connection to one municipality's database.
 *
 * The municipality ID must come from a trusted source (the auth guard or the geo
 * router), never from a request body: this class is the tenant isolation boundary.
 *
 * Pools open lazily on first use, are capped by an LRU, and drop idle connections
 * on their own, so adding a municipality adds a registry row, not code.
 */
export class TenantDbProvider {
  private readonly mainDb: MainDb;
  private readonly resolveSecret: SecretResolver;
  private readonly poolOptions: MunicipalityPoolOptions;
  private readonly handles: LRUCache<string, Promise<MunicipalityDbHandle>>;
  /** Pools that left the cache but may still be held by a running job or request. */
  private readonly retired = new Set<Pool>();
  private readonly statuses = new LRUCache<string, { status: MunicipalityStatus | null }>({
    max: 1000,
    ttl: STATUS_TTL_MS,
  });

  constructor(options: TenantDbProviderOptions) {
    this.mainDb = options.mainDb;
    this.resolveSecret = options.resolveSecret;
    this.poolOptions = options.pool ?? {};
    this.handles = new LRUCache({
      max: options.maxPools ?? 50,
      // Runs on eviction, delete and clear. The pool is not ended here: a job or request
      // that got this database before the eviction may still be using it, and an ended
      // pool refuses every query. Its idle connections close on their own instead.
      dispose: (handle) => {
        void handle.then((h) => this.retire(h.pool)).catch(() => undefined);
      },
    });
  }

  /**
   * `allow` lists the municipality statuses accepted; staff and residents only ever get
   * active ones, the platform admin also reaches municipalities being onboarded.
   */
  async forMunicipality(
    municipalityId: string,
    allow: readonly MunicipalityStatus[] = ['active'],
  ): Promise<MunicipalityDb> {
    const status = await this.statusOf(municipalityId);
    if (status === null || !allow.includes(status)) {
      throw new TenantNotFoundError(municipalityId);
    }
    let handle = this.handles.get(municipalityId);
    if (!handle) {
      const opening = this.open(municipalityId);
      handle = opening;
      this.handles.set(municipalityId, opening);
      // A failed lookup must not be cached, or the municipality stays broken.
      opening.catch(() => {
        if (this.handles.peek(municipalityId) === opening) this.handles.delete(municipalityId);
      });
    }
    return (await handle).db;
  }

  /** Drops a municipality's pool and cached status, e.g. after its db_ref or status changed. */
  evict(municipalityId: string): void {
    this.handles.delete(municipalityId);
    this.statuses.delete(municipalityId);
  }

  /**
   * Status, cached for a short while. Another process (the admin API) may suspend a
   * municipality: every process sees it within STATUS_TTL_MS, without a restart.
   */
  private async statusOf(municipalityId: string): Promise<MunicipalityStatus | null> {
    const cached = this.statuses.get(municipalityId);
    if (cached !== undefined) return cached.status;
    const [row] = await this.mainDb
      .select({ status: municipality.status })
      .from(municipality)
      .where(eq(municipality.id, municipalityId))
      .limit(1);
    const status = row?.status ?? null;
    this.statuses.set(municipalityId, { status });
    return status;
  }

  async close(): Promise<void> {
    const open = await Promise.allSettled([...this.handles.values()]);
    this.handles.clear();
    const pools = new Set(this.retired);
    for (const result of open) if (result.status === 'fulfilled') pools.add(result.value.pool);
    this.retired.clear();
    await Promise.allSettled([...pools].map((pool) => pool.end()));
  }

  /** Keeps an evicted pool until it holds no connection, so shutdown can still end it. */
  private retire(pool: Pool): void {
    this.retired.add(pool);
    for (const old of this.retired) if (old.totalCount === 0) this.retired.delete(old);
  }

  private async open(municipalityId: string): Promise<MunicipalityDbHandle> {
    const [row] = await this.mainDb
      .select({ dbRef: municipality.dbRef })
      .from(municipality)
      .where(eq(municipality.id, municipalityId))
      .limit(1);
    if (!row) throw new TenantNotFoundError(municipalityId);
    return createMunicipalityDb(row.dbRef, this.resolveSecret, this.poolOptions);
  }
}
