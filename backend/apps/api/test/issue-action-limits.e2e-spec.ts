import type { INestApplication } from '@nestjs/common';
import {
  TenantDbProvider,
  createIssueFromReport,
  inArray,
  mainSchema,
  municipalitySchema,
  newId,
  newRefCode,
  syncIssueIndex,
  type MainDb,
  type MunicipalityDb,
} from '@nit/db';
import { DAILY_STILL_THERE_LIMIT, DAILY_SUPPORT_LIMIT, DAY_MS } from '@nit/shared';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { ENV, type Env } from '../src/config/env.js';
import { MAIN_DB } from '../src/infra/database/database.module.js';
import { IssueActionLimitService } from '../src/modules/devices/issue-action-limit.service.js';
import { startApp } from './support/app.js';

const { issueIndex } = mainSchema;
const { issue, outbox } = municipalitySchema;
const MUNICIPALITY = 'mun_demo';
/** Addresses reserved for documentation: never a real resident's. */
const ADDRESS = '203.0.113.9';
const OTHER_ADDRESS = '198.51.100.4';

describe('Limits on what one device or one address can do to issues (e2e)', () => {
  let app: INestApplication;
  let http: ReturnType<INestApplication['getHttpServer']>;
  let mainDb: MainDb;
  let db: MunicipalityDb;
  let limits: IssueActionLimitService;
  let perAddress: number;
  const issues: string[] = [];

  beforeAll(async () => {
    app = await startApp();
    http = app.getHttpServer();
    mainDb = app.get(MAIN_DB);
    db = await app.get(TenantDbProvider).forMunicipality(MUNICIPALITY);
    limits = app.get(IssueActionLimitService);
    perAddress = app.get<Env>(ENV).SUPPORTS_PER_ADDRESS_PER_ISSUE_PER_DAY;
  });

  afterAll(async () => {
    await db.delete(outbox).where(inArray(outbox.aggregateId, issues));
    await db.delete(issue).where(inArray(issue.id, issues));
    await mainDb.delete(issueIndex).where(inArray(issueIndex.issueId, issues));
    await app.close();
  });

  /** An open public issue, old enough to be asked about. */
  async function newIssue(): Promise<string> {
    const { issueId } = await db.transaction((tx) =>
      createIssueFromReport(tx, {
        reportId: newId('report'),
        refCode: newRefCode(),
        status: 'reported',
        category: 'streetlight',
        severity: 'low',
        title: { en: 'Broken light' },
        description: null,
        location: { lat: 33.962 + Math.random() * 0.035, lng: 35.602 + Math.random() * 0.055 },
        fieldRoleId: null,
        needsReview: false,
        reportedAt: new Date(Date.now() - 20 * DAY_MS),
        photos: [],
      }),
    );
    issues.push(issueId);
    await syncIssueIndex({ mainDb, tenantDb: db, municipalityId: MUNICIPALITY });
    return issueId;
  }

  const newDevice = async () =>
    (await request(http).post('/v1/devices').expect(201)).body.deviceId as string;
  const support = (issueId: string, device: string) =>
    request(http).post(`/v1/issues/${issueId}/support`).set('X-Device-Id', device);
  const answer = (issueId: string, device: string) =>
    request(http)
      .post(`/v1/issues/${issueId}/still-there`)
      .set('X-Device-Id', device)
      .send({ answer: 'yes' });
  /** Uses up all but `left` of what the device may still do today. */
  async function useUp(action: 'support' | 'still_there', device: string, left: number) {
    const limit = action === 'support' ? DAILY_SUPPORT_LIMIT : DAILY_STILL_THERE_LIMIT;
    for (let used = 0; used < limit - left; used += 1) {
      await limits.consume(action, { deviceId: device, issueId: newId('issue') });
    }
  }

  it('lets a device support only so many issues a day', async () => {
    const [first, second] = [await newIssue(), await newIssue()];
    const device = await newDevice();
    await useUp('support', device, 1);

    expect((await support(first, device).expect(200)).body).toMatchObject({ added: true });
    const refused = await support(second, device).expect(429);

    expect(refused.body.error).toMatchObject({
      code: 'RATE_LIMITED',
      details: { limit: DAILY_SUPPORT_LIMIT },
    });
    expect(Date.parse(refused.body.error.details.resetsAt)).toBeGreaterThan(Date.now());
    expect(Number(refused.headers['retry-after'])).toBeGreaterThan(0);
    // Taking a support back is never limited, and another device is not affected.
    await request(http)
      .delete(`/v1/issues/${first}/support`)
      .set('X-Device-Id', device)
      .expect(200);
    await support(second, await newDevice()).expect(200);
  });

  it('does not count a support that added nothing', async () => {
    const [first, second] = [await newIssue(), await newIssue()];
    const device = await newDevice();
    await useUp('support', device, 2);

    await support(first, device).expect(200);
    // Already supported, and an issue that does not exist: neither uses up the day.
    expect((await support(first, device).expect(200)).body).toMatchObject({ added: false });
    await support(newId('issue'), device).expect(404);

    expect((await support(second, device).expect(200)).body).toMatchObject({ added: true });
  });

  it('lets a device answer "is it still there?" only so many times a day', async () => {
    const [first, second] = [await newIssue(), await newIssue()];
    const device = await newDevice();
    await useUp('still_there', device, 1);

    expect((await answer(first, device).expect(200)).body).toMatchObject({ counted: true });
    const refused = await answer(second, device).expect(429);

    expect(refused.body.error).toMatchObject({
      code: 'RATE_LIMITED',
      details: { limit: DAILY_STILL_THERE_LIMIT },
    });
    // Refused, so not counted on the issue: the next answer is its first.
    const other = await answer(second, await newDevice()).expect(200);
    expect(other.body).toMatchObject({ counted: true, stillThere: { yes: 1 } });
  });

  it('lets only so many devices at one network address support the same issue in a day', async () => {
    const [crowded, other] = [newId('issue'), newId('issue')];
    const supportFrom = (address: string, issueId: string) =>
      limits.consume('support', { deviceId: newDeviceId(), issueId, address });

    for (let device = 0; device < perAddress; device += 1) await supportFrom(ADDRESS, crowded);

    await expect(supportFrom(ADDRESS, crowded)).rejects.toMatchObject({
      code: 'RATE_LIMITED',
      details: { limit: perAddress },
    });
    // Another issue from that address, and that issue from another address, still count.
    await supportFrom(ADDRESS, other);
    await supportFrom(OTHER_ADDRESS, crowded);
  });

  it('gives a counted support back when it is undone', async () => {
    const issueId = newId('issue');
    const device = newDeviceId();
    await useUp('support', device, 1);

    const counted = await limits.consume('support', {
      deviceId: device,
      issueId,
      address: ADDRESS,
    });
    await counted.giveBack();

    await limits.consume('support', { deviceId: device, issueId: newId('issue') });
  });
});

let made = 0;
/** A device ID of the right shape for the limit's key; never sent to the API. */
function newDeviceId(): string {
  made += 1;
  return `dev_${newId('report').slice(4)}${made}.signature`;
}
