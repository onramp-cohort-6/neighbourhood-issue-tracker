import { drizzle } from 'drizzle-orm/node-postgres';
import { migrate } from 'drizzle-orm/node-postgres/migrator';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import type { Pool } from 'pg';

// Resolves to packages/db/migrations from both src/ (tsx) and dist/ (built).
const migrationsRoot = join(dirname(fileURLToPath(import.meta.url)), '..', 'migrations');

/** Applies pending main-database migrations. Safe to run repeatedly. */
export async function migrateMain(pool: Pool): Promise<void> {
  await migrate(drizzle(pool), { migrationsFolder: join(migrationsRoot, 'main') });
}

/**
 * Applies pending migrations to one municipality database. Each database records
 * its own version, so municipalities can be migrated one at a time.
 */
export async function migrateMunicipality(pool: Pool): Promise<void> {
  await migrate(drizzle(pool), { migrationsFolder: join(migrationsRoot, 'municipality') });
}
