/**
 * republish-index.js: queues every issue of every municipality for the public index in the
 * main database, for after a restore. The worker then copies them. Safe to run again.
 */
import { createMainDb, createMunicipalityDb, envSecretResolver } from '../client.js';
import { loadRootEnv, requireEnv } from '../env.js';
import { municipality } from '../main/schema.js';
import { republishAllIssues } from '../sync/index-sync.js';

loadRootEnv();
const main = createMainDb(requireEnv('MAIN_DATABASE_URL'), 1);

try {
  const tenants = await main.db
    .select({ id: municipality.id, dbRef: municipality.dbRef })
    .from(municipality);
  for (const tenant of tenants) {
    const handle = createMunicipalityDb(tenant.dbRef, envSecretResolver, { max: 1 });
    try {
      console.log(`${tenant.id}: ${await republishAllIssues(handle.db)} issues queued`);
    } finally {
      await handle.pool.end();
    }
  }
} finally {
  await main.pool.end();
}
