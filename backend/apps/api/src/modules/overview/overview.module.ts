import { Module } from '@nestjs/common';
import { ReportsModule } from '../reports/reports.module.js';
import { OverviewController } from './overview.controller.js';
import { OverviewRepository } from './overview.repository.js';
import { OverviewService } from './overview.service.js';

/** Platform-wide reads from the issue index: the public map and the admin overview. */
@Module({
  imports: [ReportsModule],
  controllers: [OverviewController],
  providers: [OverviewService, OverviewRepository],
})
export class OverviewModule {}
