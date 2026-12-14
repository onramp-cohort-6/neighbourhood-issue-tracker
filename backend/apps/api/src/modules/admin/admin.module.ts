import { Module } from '@nestjs/common';
import { AccountsModule } from '../accounts/accounts.module.js';
import { AdminController } from './admin.controller.js';
import { AdminMunicipalitiesRepository } from './admin-municipalities.repository.js';
import { AdminMunicipalitiesService } from './admin-municipalities.service.js';

/** Platform admin: onboarding municipalities and their managers. */
@Module({
  imports: [AccountsModule],
  controllers: [AdminController],
  providers: [AdminMunicipalitiesService, AdminMunicipalitiesRepository],
})
export class AdminModule {}
