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

const { issue, outbox } = municipalitySchema;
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

  async function newIssue(): Promise<string> {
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
    expect(typeof response.body.unassignedReports).toBe('number');
    // Everything pending was just synced, so nothing is waiting.
    expect(response.body.indexLagSeconds).toBeNull();
  });
});
