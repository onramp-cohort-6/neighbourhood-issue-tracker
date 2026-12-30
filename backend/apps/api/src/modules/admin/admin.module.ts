import { Module } from '@nestjs/common';
import { AccountsModule } from '../accounts/accounts.module.js';
import { ReportsModule } from '../reports/reports.module.js';
import { AdminController } from './admin.controller.js';
import { AdminMunicipalitiesRepository } from './admin-municipalities.repository.js';
import { AdminMunicipalitiesService } from './admin-municipalities.service.js';

/** Platform admin: onboarding municipalities and their managers, and the reports nobody covers. */
@Module({
  imports: [AccountsModule, ReportsModule],
  controllers: [AdminController],
  providers: [AdminMunicipalitiesService, AdminMunicipalitiesRepository],
})
export class AdminModule {}
