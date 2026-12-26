import type { INestApplication } from '@nestjs/common';
import {
  TenantDbProvider,
  asc,
  createIssueFromReport,
  eq,
  geoPoint,
  inArray,
  mainSchema,
  municipalitySchema,
  newId,
  newRefCode,
  syncIssueIndex,
  type MainDb,
  type MunicipalityDb,
} from '@nit/db';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { MAIN_DB } from '../src/infra/database/database.module.js';
import { SEEDED, signIn, startApp } from './support/app.js';
import { dropMunicipality, onboardMunicipality } from './support/municipality.js';

const { issue, issueEvent, issueMedia, issueReport, outbox, fieldRole } = municipalitySchema;
const { issueIndex, report } = mainSchema;
const DEMO = 'mun_demo';

/** A report that reached the wrong municipality is handed to the right one. */
describe('Transferring an issue to another municipality (e2e)', () => {
  let app: INestApplication;
  let http: ReturnType<INestApplication['getHttpServer']>;
  let mainDb: MainDb;
  let demoDb: MunicipalityDb;
  let townDb: MunicipalityDb;
  let town: Awaited<ReturnType<typeof onboardMunicipality>>;
  let manager: Record<string, string>;
  let townManager: Record<string, string>;
  const issueIds: string[] = [];
  const reportIds: string[] = [];

  beforeAll(async () => {
    app = await startApp();
    http = app.getHttpServer();
    mainDb = app.get(MAIN_DB);
    demoDb = await app.get(TenantDbProvider).forMunicipality(DEMO);
    town = await onboardMunicipality(app, (await signIn(app, SEEDED.admin)).accessToken);
    townDb = await app.get(TenantDbProvider).forMunicipality(town.id);
    manager = { Authorization: `Bearer ${(await signIn(app, SEEDED.manager)).accessToken}` };
    townManager = { Authorization: `Bearer ${town.managerToken}` };
  });

  afterAll(async () => {
    if (issueIds.length > 0) {
      await demoDb.delete(outbox).where(inArray(outbox.aggregateId, issueIds));
      await demoDb.delete(issue).where(inArray(issue.id, issueIds));
      await mainDb.delete(issueIndex).where(inArray(issueIndex.issueId, issueIds));
    }
    if (reportIds.length > 0) await mainDb.delete(report).where(inArray(report.id, reportIds));
    if (town) await dropMunicipality(app, town.id, town.slug);
    await app.close();
  });

  /** An issue of the demo municipality, with its report in the main database and the index. */
  async function demoIssue(): Promise<{ issueId: string; reportId: string; refCode: string }> {
    const reportId = newId('report');
    const refCode = newRefCode();
    const [role] = await demoDb.select({ id: fieldRole.id }).from(fieldRole).limit(1);
    const { issueId } = await demoDb.transaction((tx) =>
      createIssueFromReport(tx, {
        reportId,
        refCode,
        status: 'reported',
        category: 'pothole',
        severity: 'high',
        title: { en: 'Pothole on the border road', ar: 'حفرة' },
        description: { en: 'Just past the bridge' },
        location: { lat: 33.98, lng: 35.63 },
        fieldRoleId: role!.id,
        needsReview: false,
        reportedAt: new Date(),
        photos: [{ path: `reports/${reportId}.jpg`, contentType: 'image/jpeg', bytes: 10 }],
      }),
    );
    issueIds.push(issueId);
    reportIds.push(reportId);
    await mainDb.insert(report).values({
      id: reportId,
      refCode,
      deviceKey: `transfer-${reportId}`,
      municipalityId: DEMO,
      location: geoPoint({ lat: 33.98, lng: 35.63 }),
      locale: 'en',
      photos: [{ path: `reports/${reportId}.jpg`, contentType: 'image/jpeg', bytes: 10 }],
      status: 'routed',
      issueId,
    });
    await syncIssueIndex({ mainDb, tenantDb: demoDb, municipalityId: DEMO });
    return { issueId, reportId, refCode };
  }

  const transfer = (issueId: string, body: Record<string, unknown>, as = manager) =>
    request(http).post(`/v1/staff/issues/${issueId}/transfer`).set(as).send(body);

  it('moves the issue with its photos, reports and history, and the resident follows it', async () => {
    const { issueId, reportId, refCode } = await demoIssue();
    await request(http)
      .post(`/v1/staff/issues/${issueId}/status`)
      .set(manager)
      .send({ to: 'acknowledged', version: 1 })
      .expect(200);

    const moved = await transfer(issueId, {
      toMunicipalityId: town.id,
      version: 2,
      note: 'This road is yours',
    }).expect(200);
    expect(moved.body).toEqual({ issueId, refCode, municipalityId: town.id });

    // Gone from the municipality that gave it away: the issue, its index row, its outbox.
    await request(http).get(`/v1/staff/issues/${issueId}`).set(manager).expect(404);
    expect(await demoDb.select().from(issue).where(eq(issue.id, issueId))).toEqual([]);
    expect(await demoDb.select().from(outbox).where(eq(outbox.aggregateId, issueId))).toEqual([]);
    await syncIssueIndex({ mainDb, tenantDb: demoDb, municipalityId: DEMO });
    await syncIssueIndex({ mainDb, tenantDb: townDb, municipalityId: town.id });
    const indexed = await mainDb.select().from(issueIndex).where(eq(issueIndex.issueId, issueId));
    expect(indexed.map((row) => [row.municipalityId, row.status])).toEqual([[town.id, 'reported']]);

    // Whole in the municipality that received it, and waiting to be routed there.
    const detail = await request(http)
      .get(`/v1/staff/issues/${issueId}`)
      .set(townManager)
      .expect(200);
    expect(detail.body).toMatchObject({
      id: issueId,
      refCode,
      status: 'reported',
      severity: 'high',
      title: { en: 'Pothole on the border road', ar: 'حفرة' },
      fieldRoleId: null,
      assigneeId: null,
      version: 3,
    });
    expect(detail.body.media).toHaveLength(1);
    expect(detail.body.history[0]).toMatchObject({
      type: 'status_changed',
      reason: 'TRANSFERRED',
      note: 'This road is yours',
      fromStatus: 'acknowledged',
      toStatus: 'reported',
    });
    const history = await townDb
      .select({ type: issueEvent.type })
      .from(issueEvent)
      .where(eq(issueEvent.issueId, issueId))
      .orderBy(asc(issueEvent.id));
    expect(history.map((event) => event.type)).toEqual([
      'created',
      'status_changed',
      'status_changed',
    ]);
    expect(
      await townDb.select().from(issueMedia).where(eq(issueMedia.issueId, issueId)),
    ).toHaveLength(1);
    expect(
      await townDb.select().from(issueReport).where(eq(issueReport.reportId, reportId)),
    ).toHaveLength(1);

    // The resident's report now points at the municipality that has the issue.
    const [followed] = await mainDb
      .select({ municipalityId: report.municipalityId, issueId: report.issueId })
      .from(report)
      .where(eq(report.id, reportId));
    expect(followed).toEqual({ municipalityId: town.id, issueId });

    // Both municipalities keep a record: the one that gave it away, although the issue is gone.
    const auditOf = async (as: Record<string, string>) =>
      (
        await request(http)
          .get('/v1/staff/audit-log')
          .query({ targetId: issueId })
          .set(as)
          .expect(200)
      ).body.items.map((entry: { action: string; actor: { displayName: string | null } }) => [
        entry.action,
        entry.actor.displayName === null,
      ]);
    expect(await auditOf(manager)).toEqual([
      ['issue.transferred_out', false],
      ['issue.status_changed', false],
    ]);
    expect(await auditOf(townManager)).toEqual([['issue.transferred_in', true]]);
  });

  it('refuses a transfer that cannot or must not happen', async () => {
    const { issueId } = await demoIssue();
    const invalid = async (toMunicipalityId: string) => {
      const response = await transfer(issueId, { toMunicipalityId, version: 1 }).expect(400);
      expect(response.body.error.details.fields[0]).toMatchObject({
        path: 'toMunicipalityId',
        code: 'INVALID_VALUE',
      });
    };
    await invalid(DEMO);
    await invalid('mun_does_not_exist');

    const stale = await transfer(issueId, { toMunicipalityId: town.id, version: 9 }).expect(409);
    expect(stale.body.error.code).toBe('VERSION_CONFLICT');
    await transfer(newId('issue'), { toMunicipalityId: town.id, version: 1 }).expect(404);
    // Another municipality cannot take an issue: to them it does not exist.
    await transfer(issueId, { toMunicipalityId: DEMO, version: 1 }, townManager).expect(404);
    const officer = { Authorization: `Bearer ${(await signIn(app, SEEDED.roads)).accessToken}` };
    await transfer(issueId, { toMunicipalityId: town.id, version: 1 }, officer).expect(403);

    await request(http)
      .post(`/v1/staff/issues/${issueId}/status`)
      .set(manager)
      .send({ to: 'rejected', version: 1, note: 'Not an issue' })
      .expect(200);
    const closed = await transfer(issueId, { toMunicipalityId: town.id, version: 2 }).expect(422);
    expect(closed.body.error).toMatchObject({
      code: 'INVALID_TRANSITION',
      details: { reason: 'ISSUE_CLOSED' },
    });
    expect(await demoDb.select().from(issue).where(eq(issue.id, issueId))).toHaveLength(1);
  });
});
