import { Global, Inject, Module, type OnApplicationShutdown } from '@nestjs/common';
import {
  TenantDbProvider,
  createMainDb,
  envSecretResolver,
  type MainDb,
  type MainDbHandle,
} from '@nit/db';
import { ENV, type Env } from '../../config/env.js';

/** The main (platform-wide) database. Inject with `@Inject(MAIN_DB) db: MainDb`. */
export const MAIN_DB = Symbol('MAIN_DB');
/** Pool and client of the main database, for the few jobs that need the pool itself. */
export const MAIN_DB_HANDLE = Symbol('MAIN_DB_HANDLE');

/**
 * Data access for the whole app.
 *
 * - MAIN_DB: the main database.
 * - TenantDbProvider: a municipality's database, by municipality ID. The ID must
 *   come from the auth guard or the geo router, never from the request body.
 */
@Global()
@Module({
  providers: [
    {
      provide: MAIN_DB_HANDLE,
      inject: [ENV],
      useFactory: (env: Env): MainDbHandle => createMainDb(env.MAIN_DATABASE_URL),
    },
    {
      provide: MAIN_DB,
      inject: [MAIN_DB_HANDLE],
      useFactory: (handle: MainDbHandle): MainDb => handle.db,
    },
    {
      provide: TenantDbProvider,
      inject: [MAIN_DB],
      useFactory: (mainDb: MainDb) =>
        new TenantDbProvider({ mainDb, resolveSecret: envSecretResolver }),
    },
  ],
  exports: [MAIN_DB, MAIN_DB_HANDLE, TenantDbProvider],
})
export class DatabaseModule implements OnApplicationShutdown {
  constructor(
    @Inject(MAIN_DB_HANDLE) private readonly main: MainDbHandle,
    @Inject(TenantDbProvider) private readonly tenants: TenantDbProvider,
  ) {}

  async onApplicationShutdown(): Promise<void> {
    await this.tenants.close();
    await this.main.pool.end();
  }
}
