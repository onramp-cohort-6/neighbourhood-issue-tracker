import { drizzle, type NodePgDatabase } from 'drizzle-orm/node-postgres';
import { Pool } from 'pg';
import * as mainSchema from './main/schema.js';
import type { DbRef } from './main/schema.js';
import * as municipalitySchema from './municipality/schema.js';

export type MainDb = NodePgDatabase<typeof mainSchema>;
export type MunicipalityDb = NodePgDatabase<typeof municipalitySchema>;

/** Looks up a secret by name. Env vars locally; a secrets manager in production. */
export type SecretResolver = (name: string) => string | undefined;

export const envSecretResolver: SecretResolver = (name) => process.env[name];

export interface MainDbHandle {
  pool: Pool;
  db: MainDb;
}

/**
 * An idle connection can be closed from the server side (a restart, a dropped database,
 * a network cut). pg then emits `error` on the pool, and with no listener that ends the
 * process. The broken connection is already removed; the next query opens a new one.
 */
function survivesDroppedConnections(pool: Pool): Pool {
  pool.on('error', () => undefined);
  return pool;
}

export function createMainDb(connectionString: string, max = 10): MainDbHandle {
  const pool = survivesDroppedConnections(new Pool({ connectionString, max }));
  return { pool, db: drizzle(pool, { schema: mainSchema }) };
}

export interface MunicipalityDbHandle {
  pool: Pool;
  db: MunicipalityDb;
}

export interface MunicipalityPoolOptions {
  /** Max connections per municipality. Small: there is one pool per municipality. */
  max?: number;
  /** Idle connections close after this long, so a quiet municipality holds none. */
  idleTimeoutMillis?: number;
}

export function createMunicipalityDb(
  ref: DbRef,
  resolveSecret: SecretResolver,
  options: MunicipalityPoolOptions = {},
): MunicipalityDbHandle {
  const password = resolveSecret(ref.passwordSecret);
  if (password === undefined) {
    throw new Error(`Secret "${ref.passwordSecret}" for database "${ref.database}" is not set`);
  }
  const pool = survivesDroppedConnections(
    new Pool({
      host: ref.host,
      port: ref.port,
      database: ref.database,
      user: ref.user,
      password,
      max: options.max ?? 5,
      idleTimeoutMillis: options.idleTimeoutMillis ?? 30_000,
    }),
  );
  return { pool, db: drizzle(pool, { schema: municipalitySchema }) };
}
