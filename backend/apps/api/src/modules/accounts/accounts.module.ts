import { Module } from '@nestjs/common';
import { AccountsRepository } from './accounts.repository.js';
import { StaffAccountsService } from './staff-accounts.service.js';
import { StaffRowsRepository } from './staff-rows.repository.js';

/** Creating, changing and deactivating staff accounts, and their setup links. */
@Module({
  providers: [StaffAccountsService, AccountsRepository, StaffRowsRepository],
  exports: [StaffAccountsService, AccountsRepository],
})
export class AccountsModule {}
