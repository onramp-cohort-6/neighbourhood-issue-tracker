import { eq } from 'drizzle-orm';
import { LRUCache } from 'lru-cache';
import {
  createMunicipalityDb,
  type MainDb,
  type MunicipalityDb,
  type MunicipalityDbHandle,
  type MunicipalityPoolOptions,
  type SecretResolver,
} from './client.js';
import { municipality } from './main/schema.js';

export class TenantNotFoundError extends Error {
  constructor(readonly municipalityId: string) {
    super(`Municipality "${municipalityId}" is not registered or not active`);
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

  constructor(options: TenantDbProviderOptions) {
    this.mainDb = options.mainDb;
    this.resolveSecret = options.resolveSecret;
    this.poolOptions = options.pool ?? {};
    this.handles = new LRUCache({
      max: options.maxPools ?? 50,
      // Runs on eviction, delete and clear: the pool never outlives its cache entry.
      dispose: (handle) => {
        void handle.then((h) => h.pool.end()).catch(() => undefined);
      },
    });
  }

  async forMunicipality(municipalityId: string): Promise<MunicipalityDb> {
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

  /** Drops a municipality's pool, e.g. after its db_ref changed. */
  evict(municipalityId: string): void {
    this.handles.delete(municipalityId);
  }

  async close(): Promise<void> {
    const open = [...this.handles.values()];
    this.handles.clear();
    await Promise.allSettled(open.map((handle) => handle.then((h) => h.pool.end())));
  }

  private async open(municipalityId: string): Promise<MunicipalityDbHandle> {
    const [row] = await this.mainDb
      .select({ dbRef: municipality.dbRef, status: municipality.status })
      .from(municipality)
      .where(eq(municipality.id, municipalityId))
      .limit(1);
    if (!row || row.status !== 'active') throw new TenantNotFoundError(municipalityId);
    return createMunicipalityDb(row.dbRef, this.resolveSecret, this.poolOptions);
  }
}
