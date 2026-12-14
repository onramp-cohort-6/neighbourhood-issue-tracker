import { Global, Module } from '@nestjs/common';
import { TenantDb } from '../tenancy/tenant-db.service.js';
import { AccessTokenService } from './access-token.service.js';

/** What the access guard and tenant-scoped services need, available everywhere. */
@Global()
@Module({
  providers: [AccessTokenService, TenantDb],
  exports: [AccessTokenService, TenantDb],
})
export class AuthCoreModule {}
