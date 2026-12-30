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
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { MAIN_DB } from '../src/infra/database/database.module.js';
import { SEEDED, signIn, startApp } from './support/app.js';

const { issue, issueEvent, outbox } = municipalitySchema;
const { issueIndex } = mainSchema;
const MUNICIPALITY = 'mun_demo';

describe('Public map and admin overview (e2e)', () => {
  let app: INestApplication;
  let http: ReturnType<INestApplication['getHttpServer']>;
  let mainDb: MainDb;
  let db: MunicipalityDb;
  const created: string[] = [];
  // A random spot inside the demo boundary, with a box of about 200 m around it.
  const point = { lat: 33.962 + Math.random() * 0.035, lng: 35.602 + Math.random() * 0.055 };
  const bbox = [point.lng - 0.001, point.lat - 0.001, point.lng + 0.001, point.lat + 0.001].join(
    ',',
  );

  beforeAll(async () => {
    app = await startApp();
    http = app.getHttpServer();
    mainDb = app.get(MAIN_DB);
    db = await app.get(TenantDbProvider).forMunicipality(MUNICIPALITY);
  });

  afterAll(async () => {
    if (created.length > 0) {
      await db.delete(outbox).where(inArray(outbox.aggregateId, created));
      await db.delete(issue).where(inArray(issue.id, created));
      await mainDb.delete(issueIndex).where(inArray(issueIndex.issueId, created));
    }
    await app.close();
  });

  /** What the worker does after every change: copy pending changes to the index. */
  const sync = () => syncIssueIndex({ mainDb, tenantDb: db, municipalityId: MUNICIPALITY });

  async function newIssue(
    overrides: Partial<Parameters<typeof createIssueFromReport>[1]> = {},
  ): Promise<string> {
    const { issueId } = await db.transaction((tx) =>
      createIssueFromReport(tx, {
        reportId: newId('report'),
        refCode: newRefCode(),
        status: 'reported',
        category: 'streetlight',
        severity: 'low',
        title: { en: 'Map test light', ar: 'إنارة' },
        description: { en: 'Private words of the resident' },
        location: point,
        fieldRoleId: null,
        needsReview: false,
        reportedAt: new Date(),
        photos: [],
        ...overrides,
      }),
    );
    created.push(issueId);
    return issueId;
  }

  const idsIn = async (query: Record<string, string>) => {
    const response = await request(http).get('/v1/map/issues').query(query).expect(200);
    return response.body.items.map((item: { id: string }) => item.id) as string[];
  };

  it('shows an issue inside the box once it is in the index, without resident data', async () => {
    const id = await newIssue();
    await sync();

    const response = await request(http).get('/v1/map/issues').query({ bbox }).expect(200);
    const item = response.body.items.find((entry: { id: string }) => entry.id === id);

    expect(item).toMatchObject({
      municipalityId: MUNICIPALITY,
      status: 'reported',
      category: 'streetlight',
      title: { en: 'Map test light', ar: 'إنارة' },
    });
    expect(item.location.lat).toBeCloseTo(point.lat, 5);
    expect(item).not.toHaveProperty('description');
    expect(response.body.truncated).toBe(false);
    expect(response.headers['cache-control']).toBe('public, max-age=30');
  });

  it('leaves out issues outside the box and other statuses', async () => {
    const id = created[0] as string;
    const far = [point.lng + 0.01, point.lat + 0.01, point.lng + 0.012, point.lat + 0.012].join(
      ',',
    );

    expect(await idsIn({ bbox: far })).not.toContain(id);
    expect(await idsIn({ bbox, status: 'resolved' })).not.toContain(id);
    expect(await idsIn({ bbox, status: 'reported,resolved' })).toContain(id);
  });

  it('never shows a rejected issue', async () => {
    const id = await newIssue();
    await sync();
    expect(await idsIn({ bbox })).toContain(id);

    const manager = (await signIn(app, SEEDED.manager)).accessToken;
    await request(http)
      .post(`/v1/staff/issues/${id}/status`)
      .set('Authorization', `Bearer ${manager}`)
      .send({ to: 'rejected', version: 1 })
      .expect(200);
    await sync();

    expect(await idsIn({ bbox })).not.toContain(id);
  });

  it('shows one public issue with its status timeline, never resident text', async () => {
    const id = await newIssue();
    await request(http).get(`/v1/issues/${id}`).expect(404); // not in the index yet
    await sync();

    const manager = (await signIn(app, SEEDED.manager)).accessToken;
    await request(http)
      .post(`/v1/staff/issues/${id}/status`)
      .set('Authorization', `Bearer ${manager}`)
      .send({ to: 'acknowledged', version: 1, note: 'Internal staff note' })
      .expect(200);
    await sync();

    const response = await request(http).get(`/v1/issues/${id}`).expect(200);
    expect(response.headers['cache-control']).toBe('public, max-age=30');
    expect(response.body).toMatchObject({
      id,
      status: 'acknowledged',
      title: { en: 'Map test light' },
      resolvedAt: null,
      resolutionPhotos: [],
    });
    expect(response.body.timeline.map((t: { status: string }) => t.status)).toEqual([
      'reported',
      'acknowledged',
    ]);
    const body = JSON.stringify(response.body);
    expect(body).not.toContain('Private words');
    expect(body).not.toContain('Internal staff note');
  });

  it('answers NOT_FOUND for a rejected issue and a malformed ID', async () => {
    const id = await newIssue();
    const manager = (await signIn(app, SEEDED.manager)).accessToken;
    await request(http)
      .post(`/v1/staff/issues/${id}/status`)
      .set('Authorization', `Bearer ${manager}`)
      .send({ to: 'rejected', version: 1 })
      .expect(200);
    await sync();
    const rejected = await request(http).get(`/v1/issues/${id}`).expect(404);
    expect(rejected.body.error.code).toBe('NOT_FOUND');
    const bad = await request(http).get('/v1/issues/not-an-id').expect(400);
    expect(bad.body.error.code).toBe('VALIDATION_FAILED');
  });

  it("counts each device's support once, even when it taps twice at once", async () => {
    const id = await newIssue();
    await sync();
    const device = (await request(http).post('/v1/devices').expect(201)).body.deviceId as string;
    const support = (who: string) =>
      request(http).post(`/v1/issues/${id}/support`).set('X-Device-Id', who);

    await request(http).post(`/v1/issues/${id}/support`).expect(401);
    const [first, second] = await Promise.all([support(device), support(device)]);
    expect([first.status, second.status]).toEqual([200, 200]);
    expect([first.body.added, second.body.added].sort()).toEqual([false, true]);
    expect(second.body.upvoteCount).toBe(1);

    const other = (await request(http).post('/v1/devices').expect(201)).body.deviceId as string;
    const third = await support(other).expect(200);
    expect(third.body).toEqual({ issueId: id, upvoteCount: 2, added: true });

    // The municipality database never holds the device.
    const stored = await db
      .select()
      .from(issueEvent)
      .where(inArray(issueEvent.issueId, [id]));
    expect(JSON.stringify(stored)).not.toContain(device.slice('dev_'.length, device.indexOf('.')));

    await sync();
    const map = await request(http).get('/v1/map/issues').query({ bbox }).expect(200);
    expect(map.body.items.find((item: { id: string }) => item.id === id)?.upvoteCount).toBe(2);
  });

  it('lets a device take its support back, once, and give it again', async () => {
    const id = await newIssue();
    await sync();
    const device = (await request(http).post('/v1/devices').expect(201)).body.deviceId as string;
    const call = (method: 'post' | 'delete') =>
      request(http)[method](`/v1/issues/${id}/support`).set('X-Device-Id', device);

    expect((await call('delete').expect(200)).body).toMatchObject({ removed: false });
    await call('post').expect(200);
    const taps = await Promise.all([call('delete'), call('delete')]);
    expect(taps.map((tap) => tap.body.removed).sort()).toEqual([false, true]);
    expect(taps.map((tap) => tap.body.upvoteCount)).toEqual([0, 0]);

    // Nothing about the support is kept.
    const events = await db
      .select()
      .from(issueEvent)
      .where(inArray(issueEvent.issueId, [id]));
    expect(events.map((event) => event.type)).toEqual(['created']);

    expect((await call('post').expect(200)).body).toMatchObject({ added: true, upvoteCount: 1 });
    await request(http).delete(`/v1/issues/${id}/support`).expect(401);
    await request(http)
      .delete(`/v1/issues/${newId('issue')}/support`)
      .set('X-Device-Id', device)
      .expect(404);
  });

  it('refuses support for a closed or unknown issue, with codes', async () => {
    const device = (await request(http).post('/v1/devices').expect(201)).body.deviceId as string;
    const unknown = await request(http)
      .post(`/v1/issues/${newId('issue')}/support`)
      .set('X-Device-Id', device)
      .expect(404);
    expect(unknown.body.error.code).toBe('NOT_FOUND');

    const id = await newIssue();
    await db
      .update(issue)
      .set({ status: 'resolved' })
      .where(inArray(issue.id, [id]));
    await mainDb
      .update(issueIndex)
      .set({ status: 'resolved' })
      .where(inArray(issueIndex.issueId, [id]));
    await sync();
    const closed = await request(http)
      .post(`/v1/issues/${id}/support`)
      .set('X-Device-Id', device)
      .expect(422);
    expect(closed.body.error).toMatchObject({
      code: 'INVALID_TRANSITION',
      details: { reason: 'ISSUE_CLOSED' },
    });
  });

  it('lists open issues near a point, nearest first, filtered by category', async () => {
    const id = await newIssue();
    await sync();

    const near = await request(http)
      .get('/v1/map/nearby')
      .query({ lat: point.lat, lng: point.lng + 0.0005 })
      .expect(200);
    const found = near.body.items.find((item: { id: string }) => item.id === id);
    expect(found).toMatchObject({ category: 'streetlight', title: { en: 'Map test light' } });
    expect(found.distanceMeters).toBeGreaterThan(30);
    expect(found.distanceMeters).toBeLessThan(60);
    const distances = near.body.items.map(
      (item: { distanceMeters: number }) => item.distanceMeters,
    );
    expect(distances).toEqual([...distances].sort((a: number, b: number) => a - b));
    expect(JSON.stringify(near.body)).not.toContain('Private words');

    const otherCategory = await request(http)
      .get('/v1/map/nearby')
      .query({ lat: point.lat, lng: point.lng, category: 'garbage' })
      .expect(200);
    expect(otherCategory.body.items.map((item: { id: string }) => item.id)).not.toContain(id);

    // About 1 km away: outside the radius.
    const far = await request(http)
      .get('/v1/map/nearby')
      .query({ lat: point.lat + 0.01, lng: point.lng })
      .expect(200);
    expect(far.body.items.map((item: { id: string }) => item.id)).not.toContain(id);

    const bad = await request(http).get('/v1/map/nearby').query({ lat: 200, lng: 0 }).expect(400);
    expect(bad.body.error.code).toBe('VALIDATION_FAILED');
  });

  it('refuses a malformed box or a non-public status with codes', async () => {
    const bad = await request(http)
      .get('/v1/map/issues')
      .query({ bbox: '35.6,33.9,35.5' })
      .expect(400);
    expect(bad.body.error.details.fields[0]).toMatchObject({
      path: 'bbox',
      code: 'INVALID_FORMAT',
    });

    await request(http).get('/v1/map/issues').query({ bbox, status: 'rejected' }).expect(400);
    await request(http).get('/v1/map/issues').expect(400);
  });

  describe('browsing', () => {
    const word = `zq${Date.now().toString(36)}`;
    let low: string;
    let critical: string;
    let high: string;

    const list = async (query: Record<string, string | number>) => {
      const response = await request(http).get('/v1/issues').query(query).expect(200);
      return response.body as { items: { id: string }[]; nextCursor: string | null };
    };
    const ids = async (query: Record<string, string | number>) =>
      (await list({ search: word, ...query })).items.map((item) => item.id);

    beforeAll(async () => {
      const title = { en: `Light ${word}`, ar: 'إنارة' };
      low = await newIssue({ title, reportedAt: new Date(Date.now() - 3000) });
      critical = await newIssue({
        title,
        severity: 'critical',
        reportedAt: new Date(Date.now() - 2000),
      });
      high = await newIssue({
        title: { fr: `100%_${word}` },
        severity: 'high',
        category: 'garbage',
        reportedAt: new Date(Date.now() - 1000),
      });
      await sync();
    });

    it('searches titles in every language and the reference code, without wildcards', async () => {
      expect(await ids({ search: word.toUpperCase() })).toEqual([high, critical, low]);
      expect(await ids({ search: `100%_${word}` })).toEqual([high]);
      expect(await ids({ search: `1%${word}` })).toEqual([]);
      const { items } = await list({ ids: low });
      const { refCode } = items[0] as unknown as { refCode: string };
      expect(await ids({ search: refCode.toLowerCase() })).toEqual([low]);
    });

    it('filters, and never shows resident data', async () => {
      expect(await ids({ category: 'garbage' })).toEqual([high]);
      expect(await ids({ severity: 'low,critical' })).toEqual([critical, low]);
      expect(await ids({ municipalityId: 'mun_none' })).toEqual([]);
      expect(await ids({ status: 'resolved' })).toEqual([]);
      const page = await list({ ids: `${low},${critical}` });
      expect(page.items.map((item) => item.id)).toEqual([critical, low]);
      expect(JSON.stringify(page)).not.toContain('Private words');
      await request(http).get('/v1/issues').query({ status: 'rejected' }).expect(400);
      await request(http).get('/v1/issues').query({ ids: 'nope' }).expect(400);
    });

    it('pages through a sort without gaps or repeats', async () => {
      const seen: string[] = [];
      let cursor: string | null = null;
      do {
        const page = await list({
          search: word,
          sort: 'severity',
          limit: 1,
          ...(cursor ? { cursor } : {}),
        });
        seen.push(...page.items.map((item) => item.id));
        cursor = page.nextCursor;
      } while (cursor);
      expect(seen).toEqual([critical, high, low]);

      const newest = await list({ search: word, limit: 1 });
      await request(http)
        .get('/v1/issues')
        .query({ sort: 'severity', cursor: newest.nextCursor })
        .expect(400);
    });

    it('counts public issues by status', async () => {
      const response = await request(http)
        .get('/v1/issues/stats')
        .query({ municipalityId: MUNICIPALITY })
        .expect(200);
      const { total, byStatus, byCategory, trend } = response.body;
      expect(byStatus.reported).toBeGreaterThanOrEqual(3);
      // Every public issue has a category, and the largest category comes first.
      const perCategory = (byCategory as { count: number }[]).map(({ count }) => count);
      expect(perCategory.reduce((sum, count) => sum + count, 0)).toBe(total);
      expect(perCategory).toEqual([...perCategory].sort((a, b) => b - a));
      // Thirty days, oldest first, ending today; the issues made above were reported today.
      expect(trend).toHaveLength(30);
      expect(trend.map(({ date }: { date: string }) => date)).toEqual(
        [...trend].map(({ date }: { date: string }) => date).sort(),
      );
      expect(trend.at(-1).reported).toBeGreaterThanOrEqual(3);
      expect(total).toBe(
        byStatus.reported + byStatus.acknowledged + byStatus.in_progress + byStatus.resolved,
      );
      const none = await request(http)
        .get('/v1/issues/stats')
        .query({ municipalityId: 'mun_none' })
        .expect(200);
      expect(none.body).toMatchObject({ total: 0, upvotes: 0, byCategory: [] });
      expect(none.body.trend.every((day: { reported: number }) => day.reported === 0)).toBe(true);
    });

    it('lets staff search their own list', async () => {
      const manager = (await signIn(app, SEEDED.manager)).accessToken;
      const response = await request(http)
        .get('/v1/staff/issues')
        .query({ search: word, severity: 'critical' })
        .set('Authorization', `Bearer ${manager}`)
        .expect(200);
      expect(response.body.items.map((item: { id: string }) => item.id)).toEqual([critical]);
    });
  });

  it('gives the platform admin, and nobody else, the overview', async () => {
    await request(http).get('/v1/admin/overview').expect(401);
    const manager = (await signIn(app, SEEDED.manager)).accessToken;
    await request(http)
      .get('/v1/admin/overview')
      .set('Authorization', `Bearer ${manager}`)
      .expect(403);

    await sync();
    const admin = (await signIn(app, SEEDED.admin)).accessToken;
    const response = await request(http)
      .get('/v1/admin/overview')
      .set('Authorization', `Bearer ${admin}`)
      .expect(200);

    const demo = response.body.municipalities.find(
      (row: { municipalityId: string }) => row.municipalityId === MUNICIPALITY,
    );
    expect(demo.open).toBeGreaterThan(0);
    expect(demo.oldestOpenAt).toMatch(/^\d{4}-\d{2}-\d{2}T/);
    expect(typeof demo.needsReview).toBe('number');
    expect(demo.urgent).toBeGreaterThanOrEqual(2);
    expect(demo.total).toBe(demo.open + demo.byStatus.resolved);
    expect(typeof response.body.unassignedReports).toBe('number');
    // Everything pending was just synced, so nothing is waiting.
    expect(response.body.indexLagSeconds).toBeNull();
  });
});
