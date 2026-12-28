import { Module } from '@nestjs/common';
import { AccountsModule } from '../accounts/accounts.module.js';
import { AuthController } from './auth.controller.js';
import { AuthRepository } from './auth.repository.js';
import { AuthService } from './auth.service.js';
import { SignInAudit } from './sign-in-audit.service.js';

/** Staff sign-in, token refresh, sign-out and passwords. */
@Module({
  imports: [AccountsModule],
  controllers: [AuthController],
  providers: [AuthService, AuthRepository, SignInAudit],
})
export class AuthModule {}
