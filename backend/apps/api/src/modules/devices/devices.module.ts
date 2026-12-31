import { Module } from '@nestjs/common';
import { DeviceIssueLimitService } from './device-issue-limit.service.js';
import { DevicesController } from './devices.controller.js';
import { IssueActionLimitService } from './issue-action-limit.service.js';
import { ReportLimitService } from './report-limit.service.js';

/** Anonymous resident devices: issuing device IDs, and the limits on what one may do in a day. */
@Module({
  controllers: [DevicesController],
  providers: [ReportLimitService, DeviceIssueLimitService, IssueActionLimitService],
  exports: [ReportLimitService, IssueActionLimitService],
})
export class DevicesModule {}
