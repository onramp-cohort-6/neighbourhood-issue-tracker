import 'reflect-metadata';
import { Controller, Inject, Post, type INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { DAILY_REPORT_LIMIT, DEVICE_ID_PATTERN, reportQuotaSchema } from '@nit/shared';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { AppModule } from '../src/app.module.js';
import { configureApp } from '../src/app.setup.js';
import { CurrentDevice } from '../src/common/auth/access.guard.js';
import { ApiDoc } from '../src/common/docs/api-doc.decorator.js';
import { ENV, type Env } from '../src/config/env.js';
import { DevicesModule } from '../src/modules/devices/devices.module.js';
import { ReportLimitService } from '../src/modules/devices/report-limit.service.js';

// Stands in for the report intake (backend/reports-intake) so the limit can be tested
// through HTTP, including the Retry-After header.
@Controller('test-reports')
class FakeReportsController {
  constructor(@Inject(ReportLimitService) private readonly limits: ReportLimitService) {}

  @Post()
  @ApiDoc({
    summary: 'test',
    description: 'test',
    whenToUse: 'test',
    usedBy: ['resident-app'],
    access: 'device',
    response: { description: 'test', schema: reportQuotaSchema },
  })
  async submit(@CurrentDevice() deviceId: string) {
    return this.limits.consume(deviceId);
  }
}

// Needs the docker-compose services (Redis).
describe('Devices and the daily report limit (e2e)', () => {
  let app: INestApplication;
  let http: ReturnType<INestApplication['getHttpServer']>;

  beforeAll(async () => {
    const moduleRef = await Test.createTestingModule({
      imports: [AppModule, DevicesModule],
      controllers: [FakeReportsController],
    }).compile();
    app = moduleRef.createNestApplication();
    configureApp(app, app.get<Env>(ENV));
    await app.init();
    http = app.getHttpServer();
  });

  afterAll(async () => {
    await app.close();
  });

  async function newDevice(): Promise<string> {
    const response = await request(http).post('/v1/devices').expect(201);
    return response.body.deviceId;
  }

  it('POST /v1/devices issues a signed device ID', async () => {
    const deviceId = await newDevice();
    expect(deviceId).toMatch(DEVICE_ID_PATTERN);
  });

  it('a resident route refuses a missing or forged device ID', async () => {
    const missing = await request(http).get('/v1/devices/me/report-quota').expect(401);
    expect(missing.body.error.code).toBe('INVALID_DEVICE_ID');

    const deviceId = await newDevice();
    const forged = `${deviceId.slice(0, -1)}${deviceId.endsWith('A') ? 'B' : 'A'}`;
    const rejected = await request(http)
      .get('/v1/devices/me/report-quota')
      .set('X-Device-Id', forged)
      .expect(401);
    expect(rejected.body.error.code).toBe('INVALID_DEVICE_ID');
  });

  it('a new device has the full quota for today', async () => {
    const deviceId = await newDevice();
    const response = await request(http)
      .get('/v1/devices/me/report-quota')
      .set('X-Device-Id', deviceId)
      .expect(200);

    expect(response.body).toMatchObject({
      limit: DAILY_REPORT_LIMIT,
      used: 0,
      remaining: DAILY_REPORT_LIMIT,
    });
    expect(new Date(response.body.resetsAt).getTime()).toBeGreaterThan(Date.now());
  });

  it(`allows ${DAILY_REPORT_LIMIT} reports a day, then answers 429 with Retry-After`, async () => {
    const deviceId = await newDevice();

    for (let used = 1; used <= DAILY_REPORT_LIMIT; used++) {
      const response = await request(http)
        .post('/v1/test-reports')
        .set('X-Device-Id', deviceId)
        .expect(201);
      expect(response.body).toMatchObject({ used, remaining: DAILY_REPORT_LIMIT - used });
    }

    const blocked = await request(http)
      .post('/v1/test-reports')
      .set('X-Device-Id', deviceId)
      .expect(429);
    expect(blocked.body.error.code).toBe('RATE_LIMITED');
    expect(blocked.body.error.details).toMatchObject({ limit: DAILY_REPORT_LIMIT });
    const retryAfter = Number(blocked.headers['retry-after']);
    expect(retryAfter).toBeGreaterThan(0);
    expect(retryAfter).toBeLessThanOrEqual(86_400);

    const quota = await request(http)
      .get('/v1/devices/me/report-quota')
      .set('X-Device-Id', deviceId)
      .expect(200);
    expect(quota.body).toMatchObject({ used: DAILY_REPORT_LIMIT, remaining: 0 });
  });

  it('counts each device separately', async () => {
    const full = await newDevice();
    const limits = app.get(ReportLimitService);
    for (let i = 0; i < DAILY_REPORT_LIMIT; i++) await limits.consume(full);

    const other = await newDevice();
    await expect(limits.consume(other)).resolves.toMatchObject({ used: 1 });
  });

  it('keeps the count exact under concurrent requests', async () => {
    const deviceId = await newDevice();
    const limits = app.get(ReportLimitService);

    const results = await Promise.allSettled(
      Array.from({ length: DAILY_REPORT_LIMIT + 5 }, () => limits.consume(deviceId)),
    );

    expect(results.filter((result) => result.status === 'fulfilled')).toHaveLength(
      DAILY_REPORT_LIMIT,
    );
    expect(results.filter((result) => result.status === 'rejected')).toHaveLength(5);
  });
});
