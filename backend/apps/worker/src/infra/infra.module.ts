import { Global, Inject, Module, type OnApplicationShutdown } from '@nestjs/common';
import {
  TenantDbProvider,
  createMainDb,
  envSecretResolver,
  loadRootEnv,
  type MainDb,
  type MainDbHandle,
} from '@nit/db';
import { ENV, parseEnv, type Env } from '../config/env.js';

export const MAIN_DB = Symbol('MAIN_DB');
const MAIN_DB_HANDLE = Symbol('MAIN_DB_HANDLE');

/** Config and databases for the worker: the same providers the API uses. */
@Global()
@Module({
  providers: [
    {
      provide: ENV,
      useFactory: (): Env => {
        loadRootEnv();
        return parseEnv();
      },
    },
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
  exports: [ENV, MAIN_DB, TenantDbProvider],
})
export class InfraModule implements OnApplicationShutdown {
  constructor(
    @Inject(MAIN_DB_HANDLE) private readonly main: MainDbHandle,
    @Inject(TenantDbProvider) private readonly tenants: TenantDbProvider,
  ) {}

  async onApplicationShutdown(): Promise<void> {
    await this.tenants.close();
    await this.main.pool.end();
  }
}
