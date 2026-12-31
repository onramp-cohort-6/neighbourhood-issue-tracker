import type { INestApplication } from '@nestjs/common';
import {
  ISSUE_CHANGED_TOPIC,
  TenantDbProvider,
  and,
  claimIssuesToAsk,
  createIssueFromReport,
  eq,
  geoPoint,
  inArray,
  loadIssueSnapshot,
  mainSchema,
  municipalitySchema,
  newId,
  newRefCode,
  republishAllIssues,
  syncIssueIndex,
  type MainDb,
  type MunicipalityDb,
} from '@nit/db';
import { DAY_MS } from '@nit/shared';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { deviceKey } from '../src/common/auth/device-id.js';
import { MAIN_DB } from '../src/infra/database/database.module.js';
import { SEEDED, signIn, startApp } from './support/app.js';

const { issueFollower, issueIndex, report } = mainSchema;
const { fieldRole, issue, outbox } = municipalitySchema;
const MUNICIPALITY = 'mun_demo';

interface Made {
  id: string;
  point: { lat: number; lng: number };
}

/**
 * An issue nobody has checked is not shown to residents: its analysis failed, the report
 * gave the AI orders, or the AI saw no civic issue in it. It waits for a staff member, or
 * for a later analysis that clears it.
 */
describe('What is public before anyone has checked it (e2e)', () => {
  let app: INestApplication;
  let http: ReturnType<INestApplication['getHttpServer']>;
  let mainDb: MainDb;
  let db: MunicipalityDb;
  let manager: { Authorization: string };
  const issues: string[] = [];
  const reports: string[] = [];

  beforeAll(async () => {
    app = await startApp();
    http = app.getHttpServer();
    mainDb = app.get(MAIN_DB);
    db = await app.get(TenantDbProvider).forMunicipality(MUNICIPALITY);
    manager = { Authorization: `Bearer ${(await signIn(app, SEEDED.manager)).accessToken}` };
  });

  afterAll(async () => {
    await mainDb.delete(issueFollower).where(inArray(issueFollower.issueId, issues));
    if (reports.length > 0) await mainDb.delete(report).where(inArray(report.id, reports));
    await db.delete(outbox).where(inArray(outbox.aggregateId, issues));
    await db.delete(issue).where(inArray(issue.id, issues));
    await mainDb.delete(issueIndex).where(inArray(issueIndex.issueId, issues));
    await app.close();
  });

  const sync = () => syncIssueIndex({ mainDb, tenantDb: db, municipalityId: MUNICIPALITY });

  async function newIssue(
    options: {
      heldBack?: boolean;
      needsReview?: boolean;
      daysOld?: number;
      reportId?: string;
    } = {},
  ): Promise<Made> {
    const point = { lat: 33.962 + Math.random() * 0.035, lng: 35.602 + Math.random() * 0.055 };
    const { issueId } = await db.transaction((tx) =>
      createIssueFromReport(tx, {
        reportId: options.reportId ?? newId('report'),
        refCode: newRefCode(),
        status: 'reported',
        category: 'other',
        severity: 'medium',
        title: { en: 'Report waiting for a check' },
        description: null,
        location: point,
        fieldRoleId: null,
        needsReview: options.needsReview ?? options.heldBack ?? false,
        heldBack: options.heldBack ?? false,
        reportedAt: new Date(Date.now() - (options.daysOld ?? 0) * DAY_MS),
        photos: [],
      }),
    );
    issues.push(issueId);
    await sync();
    return { id: issueId, point };
  }

  const newDevice = async () =>
    (await request(http).post('/v1/devices').expect(201)).body.deviceId as string;
  const idsOf = (body: { items: { id: string }[] }) => body.items.map((item) => item.id);
  const reportedCount = async () =>
    (
      await request(http)
        .get('/v1/issues/stats')
        .query({ municipalityId: MUNICIPALITY })
        .expect(200)
    ).body.byStatus.reported as number;

  /** Where residents can come across the issue. */
  async function shownIn({ id, point }: Made) {
    const d = 0.0005;
    const bbox = [point.lng - d, point.lat - d, point.lng + d, point.lat + d].join(',');
    const [list, map, nearby, page] = await Promise.all([
      request(http).get('/v1/issues').query({ ids: id }).expect(200),
      request(http).get('/v1/map/issues').query({ bbox }).expect(200),
      request(http).get('/v1/map/nearby').query(point).expect(200),
      request(http).get(`/v1/issues/${id}`),
    ]);
    return {
      list: idsOf(list.body).includes(id),
      map: idsOf(map.body).includes(id),
      nearby: idsOf(nearby.body).includes(id),
      page: page.status,
    };
  }
  const HIDDEN = { list: false, map: false, nearby: false, page: 404 };
  const PUBLIC = { list: true, map: true, nearby: true, page: 200 };

  const staffDetail = async (issueId: string) =>
    (await request(http).get(`/v1/staff/issues/${issueId}`).set(manager).expect(200)).body;

  it('keeps a held issue out of the list, the map, the nearby search, the figures and its page', async () => {
    const before = await reportedCount();

    const held = await newIssue({ heldBack: true });

    expect(await shownIn(held)).toEqual(HIDDEN);
    expect(await reportedCount()).toBe(before);
  });

  it('refuses support, a follower and a "still there" answer for a held issue', async () => {
    const held = await newIssue({ heldBack: true, daysOld: 20 });
    const device = await newDevice();
    const as = { 'X-Device-Id': device };

    await request(http).post(`/v1/issues/${held.id}/support`).set(as).expect(404);
    await request(http)
      .post(`/v1/issues/${held.id}/followers`)
      .set(as)
      .send({ email: 'someone@e2e.test', locale: 'en' })
      .expect(404);
    await request(http)
      .post(`/v1/issues/${held.id}/still-there`)
      .set(as)
      .send({ answer: 'yes' })
      .expect(404);

    // Nor does the weekly email send its followers to a page they cannot open.
    const shown = await newIssue({ daysOld: 20 });
    const asked = await claimIssuesToAsk(db, [held.id, shown.id], 14);
    expect(asked.map((row) => row.issueId)).toEqual([shown.id]);
  });

  it('tells the device that sent the report that it is still being checked', async () => {
    const device = await newDevice();
    const [heldReport, publicReport] = [newId('report'), newId('report')];
    const held = await newIssue({ heldBack: true, reportId: heldReport });
    const shown = await newIssue({ reportId: publicReport });
    reports.push(heldReport, publicReport);
    await mainDb.insert(report).values(
      [
        { id: heldReport, made: held },
        { id: publicReport, made: shown },
      ].map(({ id, made }) => ({
        id,
        refCode: newRefCode(),
        deviceKey: deviceKey(device),
        municipalityId: MUNICIPALITY,
        location: geoPoint(made.point),
        locale: 'en',
        photos: [{ path: `reports/e2e/${id}.jpg`, contentType: 'image/jpeg' as const, bytes: 1 }],
        status: 'routed' as const,
        issueId: made.id,
      })),
    );

    const mine = await request(http).get('/v1/reports/mine').set('X-Device-Id', device).expect(200);

    const byReport = new Map(
      (mine.body.items as { reportId: string }[]).map((item) => [item.reportId, item]),
    );
    expect(byReport.get(heldReport)).toMatchObject({
      issueId: held.id,
      issueStatus: 'reported',
      heldBack: true,
    });
    expect(byReport.get(publicReport)).toMatchObject({ issueId: shown.id, heldBack: false });
  });

  it('shows it to staff, marked as not public yet', async () => {
    const held = await newIssue({ heldBack: true });

    expect(await staffDetail(held.id)).toMatchObject({ heldBack: true, needsReview: true });
    const list = await request(http)
      .get('/v1/staff/issues')
      .query({ needsReview: true, limit: 100 })
      .set(manager)
      .expect(200);
    const listed = (list.body.items as { id: string; heldBack: boolean }[]).find(
      (item) => item.id === held.id,
    );
    expect(listed).toMatchObject({ heldBack: true });
  });

  it('becomes public when staff confirm what it is', async () => {
    const held = await newIssue({ heldBack: true });
    const before = await reportedCount();

    const confirmed = await request(http)
      .patch(`/v1/staff/issues/${held.id}/classification`)
      .set(manager)
      .send({ category: 'pothole', version: 1 })
      .expect(200);
    await sync();

    expect(confirmed.body).toMatchObject({ heldBack: false, needsReview: false });
    expect(await shownIn(held)).toEqual(PUBLIC);
    expect(await reportedCount()).toBe(before + 1);
  });

  it('becomes public when staff move it forward or give it to someone', async () => {
    const [moved, given] = [await newIssue({ heldBack: true }), await newIssue({ heldBack: true })];
    const [team] = await db.select({ id: fieldRole.id }).from(fieldRole).limit(1);

    await request(http)
      .post(`/v1/staff/issues/${moved.id}/status`)
      .set(manager)
      .send({ to: 'acknowledged', version: 1 })
      .expect(200);
    const assigned = await request(http)
      .patch(`/v1/staff/issues/${given.id}/assignment`)
      .set(manager)
      .send({ fieldRoleId: team!.id, version: 1 })
      .expect(200);
    await sync();

    expect(await staffDetail(moved.id)).toMatchObject({ heldBack: false });
    // Given to someone: a person has seen it, though nobody confirmed the category yet.
    expect(assigned.body).toMatchObject({ heldBack: false, needsReview: true });
    expect(await shownIn(moved)).toEqual(PUBLIC);
    expect(await shownIn(given)).toEqual(PUBLIC);
  });

  it('leaves public an issue the AI was merely not sure about', async () => {
    const unsure = await newIssue({ needsReview: true });

    expect(await staffDetail(unsure.id)).toMatchObject({ needsReview: true, heldBack: false });
    expect(await shownIn(unsure)).toEqual(PUBLIC);
  });

  it('never hides an issue because residents say it is gone', async () => {
    const old = await newIssue({ daysOld: 20 });
    for (let count = 0; count < 3; count++) {
      await request(http)
        .post(`/v1/issues/${old.id}/still-there`)
        .set('X-Device-Id', await newDevice())
        .send({ answer: 'no' })
        .expect(200);
    }
    await sync();

    expect(await staffDetail(old.id)).toMatchObject({ needsReview: true, heldBack: false });
    expect(await shownIn(old)).toEqual(PUBLIC);
  });

  it('takes a change written before the flag existed as not held', async () => {
    const made = await newIssue();
    const snapshot = await db.transaction((tx) => loadIssueSnapshot(tx, made.id));
    const { heldBack: _left, ...older } = snapshot!;
    await db.insert(outbox).values({
      topic: ISSUE_CHANGED_TOPIC,
      aggregateId: made.id,
      payload: { ...older, version: older.version + 1 },
    });

    expect(await sync()).toMatchObject({ failed: [] });

    const [row] = await mainDb.select().from(issueIndex).where(eq(issueIndex.issueId, made.id));
    expect(row).toMatchObject({ heldBack: false, sourceVersion: 2 });
  });

  it('keeps a held issue held when the index is rebuilt', async () => {
    const held = await newIssue({ heldBack: true });
    const inIndex = and(
      eq(issueIndex.municipalityId, MUNICIPALITY),
      eq(issueIndex.issueId, held.id),
    );
    await mainDb.delete(issueIndex).where(inIndex);

    await republishAllIssues(db);
    await sync();

    const [row] = await mainDb.select().from(issueIndex).where(inIndex);
    expect(row).toMatchObject({ heldBack: true });
    expect(await shownIn(held)).toEqual(HIDDEN);
  });
});
