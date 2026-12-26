import { Module } from '@nestjs/common';
import { DeviceIssueLimitService } from './device-issue-limit.service.js';
import { DevicesController } from './devices.controller.js';
import { ReportLimitService } from './report-limit.service.js';

/** Anonymous resident devices: issuing device IDs and the daily report limit. */
@Module({
  controllers: [DevicesController],
  providers: [ReportLimitService, DeviceIssueLimitService],
  exports: [ReportLimitService],
})
export class DevicesModule {}
