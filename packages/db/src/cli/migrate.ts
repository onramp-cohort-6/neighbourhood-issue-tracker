/**
 * pnpm db:migrate: migrates the main database, then every registered municipality
 * database, one at a time. A failure stops the run and names the database.
 */
import { createMainDb, createMunicipalityDb, envSecretResolver } from '../client.js';
import { loadRootEnv, requireEnv } from '../env.js';
import { municipality } from '../main/schema.js';
import { migrateMain, migrateMunicipality } from '../migrate.js';

loadRootEnv();
const main = createMainDb(requireEnv('MAIN_DATABASE_URL'), 2);

try {
  await migrateMain(main.pool);
  console.log('main: up to date');

  const tenants = await main.db
    .select({ id: municipality.id, dbRef: municipality.dbRef })
    .from(municipality);

  for (const tenant of tenants) {
    const handle = createMunicipalityDb(tenant.dbRef, envSecretResolver, { max: 1 });
    try {
      await migrateMunicipality(handle.pool);
      console.log(`${tenant.id} (${tenant.dbRef.database}): up to date`);
    } catch (error) {
      throw new Error(`Migration failed for ${tenant.id} (${tenant.dbRef.database})`, {
        cause: error,
      });
    } finally {
      await handle.pool.end();
    }
  }
} finally {
  await main.pool.end();
}
