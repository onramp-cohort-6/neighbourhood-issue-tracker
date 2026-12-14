import { Module } from '@nestjs/common';
import { DevicesModule } from '../devices/devices.module.js';
import { GeoModule } from '../geo/geo.module.js';
import { ReportsController } from './reports.controller.js';
import { ReportsRepository } from './reports.repository.js';
import { ReportsService } from './reports.service.js';

/** Resident reports: intake and "my reports". */
@Module({
  imports: [DevicesModule, GeoModule],
  controllers: [ReportsController],
  providers: [ReportsService, ReportsRepository],
  exports: [ReportsService],
})
export class ReportsModule {}
