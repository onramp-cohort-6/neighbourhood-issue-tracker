import type { INestApplication } from '@nestjs/common';
import {
  adoptUnassignedReports,
  findReportsToRunAgain,
  eq,
  geoPoint,
  inArray,
  mainSchema,
  newId,
  newRefCode,
  sql,
  type MainDb,
  type MainDbHandle,
} from '@nit/db';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { MAIN_DB_HANDLE } from '../src/infra/database/database.module.js';
import { SEEDED, signIn, startApp } from './support/app.js';
import { dropMunicipality, onboardMunicipality } from './support/municipality.js';

const { report } = mainSchema;

/**
 * A report sent from a place no municipality covers waits in the unassigned pool. The
 * platform admin sees which ones wait and where, and once a boundary covers the place
 * the report is handed to that municipality.
 */
describe('Reports outside every municipality (e2e)', () => {
  let app: INestApplication;
  let http: ReturnType<INestApplication['getHttpServer']>;
  let mainDb: MainDb;
  let admin: Record<string, string>;
  let town: Awaited<ReturnType<typeof onboardMunicipality>>;
  /** Inside the town's outline. */
  let inside: string;
  /** About 5 km north of the outline, which is 1 km wide. */
  let outside: string;
  const reportIds: string[] = [];

  async function unassigned(point: { lat: number; lng: number }): Promise<string> {
    const id = newId('report');
    await mainDb.insert(report).values({
      id,
      refCode: newRefCode(),
      deviceKey: `test-${id}`,
      municipalityId: null,
      location: geoPoint(point),
      description: 'A private sentence the admin list must not show',
      locale: 'en',
      photos: [{ path: `test/${id}.jpg`, contentType: 'image/jpeg', bytes: 1 }],
      status: 'unassigned',
      // As if the worker had already looked at it once.
      attempts: 1,
    });
    reportIds.push(id);
    return id;
  }

  const stored = async (id: string) =>
    (await mainDb.select().from(report).where(eq(report.id, id)))[0];

  /** Every page of the list, so that reports left by other runs cannot hide ours. */
  async function listed(): Promise<Record<string, unknown>[]> {
    const items: Record<string, unknown>[] = [];
    let cursor: string | undefined;
    do {
      const page = await request(http)
        .get('/v1/admin/reports/unassigned')
        .query({ limit: 100, ...(cursor ? { cursor } : {}) })
        .set(admin)
        .expect(200);
      items.push(...page.body.items);
      cursor = page.body.nextCursor ?? undefined;
    } while (cursor);
    return items;
  }

  beforeAll(async () => {
    app = await startApp();
    http = app.getHttpServer();
    mainDb = app.get<MainDbHandle>(MAIN_DB_HANDLE).db;
    const adminToken = (await signIn(app, SEEDED.admin)).accessToken;
    admin = { Authorization: `Bearer ${adminToken}` };
    // Has an outline, but is not active yet: nothing is routed to it.
    town = await onboardMunicipality(app, adminToken, { activate: false });
    inside = await unassigned(town.center);
    outside = await unassigned({ lat: town.center.lat + 0.05, lng: town.center.lng });
  });

  afterAll(async () => {
    if (reportIds.length > 0) await mainDb.delete(report).where(inArray(report.id, reportIds));
    await dropMunicipality(app, town.id, town.slug);
    await app.close();
  });

  it('is for the platform admin only', async () => {
    await request(http).get('/v1/admin/reports/unassigned').expect(401);
    const manager = { Authorization: `Bearer ${town.managerToken}` };
    await request(http).get('/v1/admin/reports/unassigned').set(manager).expect(403);
  });

  it('lists the waiting reports with their place and the nearest outline, and nothing private', async () => {
    const items = await listed();

    const first = items.find((item) => item.reportId === inside);
    expect(first).toEqual({
      reportId: inside,
      refCode: expect.any(String),
      location: {
        lat: expect.closeTo(town.center.lat, 5),
        lng: expect.closeTo(town.center.lng, 5),
      },
      submittedAt: expect.any(String),
      // Covered by an outline, and still waiting: the municipality is not active.
      nearest: {
        municipalityId: town.id,
        name: { en: `Test ${town.slug}` },
        status: 'onboarding',
        distanceMeters: 0,
      },
    });

    const second = items.find((item) => item.reportId === outside) as {
      nearest: { distanceMeters: number } | null;
    };
    // 0.05 degrees of latitude is about 5.5 km; the outline ends 0.005 degrees from its centre.
    expect(second.nearest?.distanceMeters).toBeGreaterThan(4_000);
    expect(second.nearest?.distanceMeters).toBeLessThan(6_000);
  });

  it('gives the list newest first, a page at a time', async () => {
    const page = await request(http)
      .get('/v1/admin/reports/unassigned')
      .query({ limit: 1 })
      .set(admin)
      .expect(200);

    // `outside` was sent last, and report IDs sort by time.
    expect(page.body.items.map((item: { reportId: string }) => item.reportId)).toEqual([outside]);
    const next = await request(http)
      .get('/v1/admin/reports/unassigned')
      .query({ limit: 1, cursor: page.body.nextCursor })
      .set(admin)
      .expect(200);
    expect(next.body.items.map((item: { reportId: string }) => item.reportId)).toEqual([inside]);
  });

  it('leaves a report alone while the municipality that covers it is not active', async () => {
    const adopted = await adoptUnassignedReports(mainDb);

    expect(adopted.map((row) => row.id)).not.toContain(inside);
    expect(await stored(inside)).toMatchObject({ status: 'unassigned', municipalityId: null });
  });

  it('hands a report to the municipality once an active outline covers its place', async () => {
    await request(http)
      .patch(`/v1/admin/municipalities/${town.id}`)
      .set(admin)
      .send({ status: 'active' })
      .expect(200);

    const adopted = await adoptUnassignedReports(mainDb);

    expect(adopted).toContainEqual({ id: inside, municipalityId: town.id });
    expect(adopted.map((row) => row.id)).not.toContain(outside);
    // Waiting for the worker like a report that has just come in.
    expect(await stored(inside)).toMatchObject({
      status: 'received',
      municipalityId: town.id,
      attempts: 0,
    });
    expect(await stored(outside)).toMatchObject({ status: 'unassigned', municipalityId: null });

    const ids = (await listed()).map((item) => item.reportId);
    expect(ids).not.toContain(inside);
    expect(ids).toContain(outside);
  });

  it('spaces the jobs of a handed-over report from that moment, however old the report is', async () => {
    const isDue = async () =>
      (await findReportsToRunAgain(mainDb, 10_000)).some((row) => row.id === inside);
    const after = (attempts: number, minutes: number) =>
      mainDb
        .update(report)
        .set({
          attempts,
          createdAt: sql`now() - interval '10 days'`,
          adoptedAt: sql`now() - make_interval(mins => ${minutes})`,
        })
        .where(eq(report.id, inside));

    await after(0, 0);
    expect(await isDue()).toBe(true); // the first job, in the same sweep
    await after(1, 1);
    expect(await isDue()).toBe(false);
    await after(1, 3);
    expect(await isDue()).toBe(true);
    // Half an hour of outage leaves most of its jobs for later.
    await after(6, 30);
    expect(await isDue()).toBe(false);
  });

  it('does not hand over the same report twice', async () => {
    expect((await adoptUnassignedReports(mainDb)).map((row) => row.id)).not.toContain(inside);
  });
});
