import { Global, Module } from '@nestjs/common';
import { AccessTokenService } from './access-token.service.js';

/** What the global access guard needs, available everywhere. */
@Global()
@Module({
  providers: [AccessTokenService],
  exports: [AccessTokenService],
})
export class AuthCoreModule {}
