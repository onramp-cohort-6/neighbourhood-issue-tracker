import { Controller, Get, HttpCode, Inject, Ip, Post } from '@nestjs/common';
import { ApiTags } from '@nestjs/swagger';
import {
  DAILY_REPORT_LIMIT,
  DEVICE_ID_HEADER,
  issuedDeviceSchema,
  reportQuotaSchema,
  type IssuedDevice,
  type ReportQuota,
} from '@nit/shared';
import { CurrentDevice } from '../../common/auth/access.guard.js';
import { issueDeviceId } from '../../common/auth/device-id.js';
import { ApiDoc } from '../../common/docs/api-doc.decorator.js';
import { ENV, type Env } from '../../config/env.js';
import { DeviceIssueLimitService } from './device-issue-limit.service.js';
import { ReportLimitService } from './report-limit.service.js';

const EXAMPLE_DEVICE_ID = 'dev_q3J9xk2LmP0aZ7rT1vW8yA.Hc4pQ2nR8sT6uV1wX3yZ5aB7cD9eF0gH2iJ4kL6mN8o';

@ApiTags('devices')
@Controller('devices')
export class DevicesController {
  constructor(
    @Inject(ENV) private readonly env: Env,
    @Inject(ReportLimitService) private readonly limits: ReportLimitService,
    @Inject(DeviceIssueLimitService) private readonly issueLimit: DeviceIssueLimitService,
  ) {}

  @Post()
  @HttpCode(201)
  @ApiDoc({
    summary: 'Get an anonymous device ID',
    description:
      'Issues a new anonymous device ID. Residents never create an account: this ID is what identifies a resident app install, and what the daily report limit is counted against.',
    whenToUse: `Once, the first time the resident app starts. Store the ID on the device and send it as the \`${DEVICE_ID_HEADER}\` header on every resident request. Do not request a new one while you have one.`,
    usedBy: ['resident-app'],
    access: 'public',
    response: {
      status: 201,
      description: 'The new device ID.',
      schema: issuedDeviceSchema,
      example: { deviceId: EXAMPLE_DEVICE_ID },
    },
    notes: [
      'The ID is signed by the server; a made-up or edited ID is rejected with `INVALID_DEVICE_ID`.',
      'Nothing about the device is stored or shown to municipal staff.',
      'The limit is per network address. It is far above what residents need, but many phones can share one address: on a 429, try again after `Retry-After`.',
    ],
    errors: [
      { code: 'RATE_LIMITED', when: 'Too many new IDs from this network address within an hour.' },
    ],
  })
  async issue(@Ip() address: string): Promise<IssuedDevice> {
    await this.issueLimit.consume(address);
    return { deviceId: issueDeviceId(this.env.DEVICE_ID_SECRET) };
  }

  @Get('me/report-quota')
  @ApiDoc({
    summary: 'How many reports can this device still send today?',
    description: `Returns the daily report limit (${DAILY_REPORT_LIMIT}), how many reports this device has sent today, how many remain, and when the count resets. The report day runs from midnight to midnight, Lebanon time.`,
    whenToUse:
      'When opening the report screen, to show the remaining count or to explain that the limit is reached before the resident takes a photo.',
    usedBy: ['resident-app'],
    access: 'device',
    response: {
      description: 'The quota for today.',
      schema: reportQuotaSchema,
      example: { limit: 10, used: 3, remaining: 7, resetsAt: '2026-12-10T22:00:00.000Z' },
    },
    notes: [
      'Read-only: it does not count as a report.',
      'Sending a report over the limit returns `429 RATE_LIMITED` with a `Retry-After` header.',
    ],
  })
  quota(@CurrentDevice() deviceId: string): Promise<ReportQuota> {
    return this.limits.quota(deviceId);
  }
}
