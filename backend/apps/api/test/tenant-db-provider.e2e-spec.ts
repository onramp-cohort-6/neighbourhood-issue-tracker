import { TenantDbProvider, envSecretResolver, municipalitySchema, type MainDb } from '@nit/db';
import type { INestApplication } from '@nestjs/common';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { MAIN_DB } from '../src/infra/database/database.module.js';
import { startApp } from './support/app.js';

describe('Municipality connection pools (e2e)', () => {
  let app: INestApplication;
  let provider: TenantDbProvider;

  beforeAll(async () => {
    app = await startApp();
    provider = new TenantDbProvider({
      mainDb: app.get<MainDb>(MAIN_DB),
      resolveSecret: envSecretResolver,
      maxPools: 1,
    });
  });

  afterAll(async () => {
    await provider.close();
    await app.close();
  });

  it('keeps an evicted database usable by whoever still holds it', async () => {
    const db = await provider.forMunicipality('mun_demo');
    // A job holding `db` while another request pushes it out of the cache.
    provider.evict('mun_demo');
    await new Promise((resolve) => setImmediate(resolve));

    const rows = await db
      .select({ key: municipalitySchema.tenantMeta.key })
      .from(municipalitySchema.tenantMeta);
    expect(rows.length).toBeGreaterThan(0);
    // And the next caller gets a fresh pool.
    const again = await provider.forMunicipality('mun_demo');
    expect(again).not.toBe(db);
  });
});
