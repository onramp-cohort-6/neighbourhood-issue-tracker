/**
 * pnpm db:seed: local development only. Creates one demo municipality with its own
 * database so the tenant path can be exercised end to end. Safe to run repeatedly.
 *
 * The boundary is a placeholder rectangle around Jounieh, NOT real municipal data.
 */
import { sql } from 'drizzle-orm';
import { createMainDb, createMunicipalityDb, envSecretResolver } from '../client.js';
import { loadRootEnv, requireEnv } from '../env.js';
import { toLocalizedColumns } from '../localized.js';
import { municipality, type DbRef } from '../main/schema.js';
import { migrateMunicipality } from '../migrate.js';
import { TENANT_META_MUNICIPALITY_ID, tenantMeta } from '../municipality/schema.js';

const DEMO = {
  id: 'mun_demo',
  slug: 'demo',
  // French is left out on purpose: it shows the fallback, and is what the
  // translation model will fill in once it is connected.
  name: { ar: 'بلدية تجريبية', en: 'Demo Municipality' },
  database: 'nit_mun_demo',
  boundaryWkt: 'MULTIPOLYGON(((35.60 33.96, 35.66 33.96, 35.66 34.00, 35.60 34.00, 35.60 33.96)))',
};

loadRootEnv();
if (process.env.NODE_ENV === 'production') {
  throw new Error('db:seed creates demo data and must not run in production');
}

const mainUrl = new URL(requireEnv('MAIN_DATABASE_URL'));
const main = createMainDb(mainUrl.toString(), 2);

const dbRef: DbRef = {
  host: mainUrl.hostname,
  port: Number(mainUrl.port || 5432),
  database: DEMO.database,
  user: decodeURIComponent(mainUrl.username),
  passwordSecret: 'TENANT_DB_PASSWORD',
};

try {
  const existing = await main.pool.query('select 1 from pg_database where datname = $1', [
    DEMO.database,
  ]);
  if (existing.rowCount === 0) {
    // The identifier is the constant above, not user input.
    await main.pool.query(`create database "${DEMO.database}"`);
    console.log(`created database ${DEMO.database}`);
  }

  const tenant = createMunicipalityDb(dbRef, envSecretResolver, { max: 1 });
  try {
    await migrateMunicipality(tenant.pool);
    await tenant.db
      .insert(tenantMeta)
      .values({ key: TENANT_META_MUNICIPALITY_ID, value: DEMO.id })
      .onConflictDoUpdate({ target: tenantMeta.key, set: { value: DEMO.id } });
  } finally {
    await tenant.pool.end();
  }

  const name = toLocalizedColumns(DEMO.name);
  const boundary = sql<string>`ST_GeogFromText(${DEMO.boundaryWkt})`;
  await main.db
    .insert(municipality)
    .values({
      id: DEMO.id,
      slug: DEMO.slug,
      nameEn: name.en,
      nameAr: name.ar,
      nameFr: name.fr,
      nameI18n: name.i18n,
      status: 'active',
      dbRef,
      boundary,
    })
    .onConflictDoUpdate({
      target: municipality.id,
      set: { status: 'active', dbRef, boundary, updatedAt: sql`now()` },
    });

  console.log(`seeded ${DEMO.id} -> ${DEMO.database}`);
} finally {
  await main.pool.end();
}
