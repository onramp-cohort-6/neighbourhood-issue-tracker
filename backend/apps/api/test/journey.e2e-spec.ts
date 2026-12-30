import type { INestApplication } from '@nestjs/common';
import { getQueueToken } from '@nestjs/bullmq';
import {
  TenantDbProvider,
  eq,
  findDuplicateCandidate,
  mainSchema,
  municipalitySchema,
  syncIssueIndex,
  type MainDb,
  type MunicipalityDb,
} from '@nit/db';
import { QUEUES } from '@nit/shared';
import type { Queue } from 'bullmq';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
// The worker's own pipeline, run in-process: this test plays the worker's part.
import { FakeCivicAI } from '../../worker/src/ai/fake-civic-ai.js';
import { ReportPipeline } from '../../worker/src/reports/report-pipeline.js';
import { ENV, type Env } from '../src/config/env.js';
import { MAIN_DB } from '../src/infra/database/database.module.js';
import { SEEDED, removePhotos, signIn, startApp } from './support/app.js';

const { report, issueIndex } = mainSchema;
const { issue, outbox } = municipalitySchema;
const MUNICIPALITY = 'mun_demo';
const JPEG = Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10, 0x4a, 0x46, 0x49, 0x46]);

/**
 * The whole path of a report, across the API, the worker's pipeline, a municipality
 * database and the main index:
 * resident sends -> classified and routed -> staff act -> resident sees the progress.
 */
describe('A report from resident to resolution (e2e)', () => {
  let app: INestApplication;
  let http: ReturnType<INestApplication['getHttpServer']>;
  let mainDb: MainDb;
  let db: MunicipalityDb;
  let pipeline: ReportPipeline;
  let reportId: string | undefined;
  let issueId: string | undefined;
  const photoUrls: string[] = [];

  beforeAll(async () => {
    app = await startApp();
    http = app.getHttpServer();
    mainDb = app.get(MAIN_DB);
    const tenants = app.get(TenantDbProvider);
    db = await tenants.forMunicipality(MUNICIPALITY);
    pipeline = new ReportPipeline(mainDb, tenants, new FakeCivicAI(), {
      AI_REVIEW_BELOW_CONFIDENCE: 0.5,
      MEDIA_URL_SECRET: app.get<Env>(ENV).MEDIA_URL_SECRET,
    });
  });

  afterAll(async () => {
    if (issueId) {
      await db.delete(outbox).where(eq(outbox.aggregateId, issueId));
      await db.delete(issue).where(eq(issue.id, issueId));
      await mainDb.delete(issueIndex).where(eq(issueIndex.issueId, issueId));
    }
    await removePhotos(app, photoUrls);
    if (reportId) {
      await app.get<Queue>(getQueueToken(QUEUES.reportProcessing)).remove(reportId);
      await mainDb.delete(report).where(eq(report.id, reportId));
    }
    await app.close();
  });

  const sync = () => syncIssueIndex({ mainDb, tenantDb: db, municipalityId: MUNICIPALITY });

  /**
   * A random spot with no open pothole near it. The demo municipality fills up with
   * issues from other runs, and a report next to one would join it instead of starting
   * its own.
   */
  async function freePoint() {
    for (let tries = 0; tries < 50; tries += 1) {
      const location = {
        lat: 33.962 + Math.random() * 0.035,
        lng: 35.602 + Math.random() * 0.055,
      };
      if ((await findDuplicateCandidate(db, { category: 'pothole', location })) === null) {
        return location;
      }
    }
    throw new Error('No spot without an open pothole in the demo municipality');
  }

  it('carries a report all the way through', async () => {
    // 1. The resident sends a report from a fresh device.
    const device = (await request(http).post('/v1/devices').expect(201)).body.deviceId as string;
    const point = await freePoint();
    const receipt = await request(http)
      .post('/v1/reports')
      .set('X-Device-Id', device)
      .field('lat', String(point.lat))
      .field('lng', String(point.lng))
      .field('description', 'Deep pothole in the middle of the road')
      .field('locale', 'en')
      .attach('photos', JPEG, 'pothole.jpg')
      .expect(202);
    reportId = receipt.body.reportId as string;
    expect(receipt.body.status).toBe('received');

    const mine = () => request(http).get('/v1/reports/mine').set('X-Device-Id', device).expect(200);
    expect((await mine()).body.items[0]).toMatchObject({ status: 'received', issueStatus: null });

    // 2. The worker classifies it, creates the issue and copies it to the index.
    const outcome = await pipeline.process(reportId);
    expect(outcome.result).toBe('created');
    issueId = (outcome as { issueId: string }).issueId;
    await sync();
    expect((await mine()).body.items[0]).toMatchObject({
      status: 'routed',
      issueStatus: 'reported',
      issueId,
      title: expect.objectContaining({ en: expect.any(String) }),
    });

    // 3. It was routed to the roads team: their officer sees it, with the resident's photo.
    const officer = { Authorization: `Bearer ${(await signIn(app, SEEDED.roads)).accessToken}` };
    const detail = await request(http).get(`/v1/staff/issues/${issueId}`).set(officer).expect(200);
    expect(detail.body).toMatchObject({ category: 'pothole', status: 'reported', version: 1 });
    expect(detail.body.media).toHaveLength(1);
    const photo = await request(http).get(detail.body.media[0].url).expect(200);
    expect(Buffer.compare(photo.body, JPEG)).toBe(0);

    // 4. The officer works on it and resolves it with a photo of the fix.
    let version = 1;
    for (const to of ['acknowledged', 'in_progress']) {
      const moved = await request(http)
        .post(`/v1/staff/issues/${issueId}/status`)
        .set(officer)
        .send({ to, version })
        .expect(200);
      version = moved.body.version;
    }
    await sync();
    expect((await mine()).body.items[0].issueStatus).toBe('in_progress');

    const resolved = await request(http)
      .post(`/v1/staff/issues/${issueId}/resolve`)
      .set(officer)
      .field('note', 'Filled and compacted')
      .field('version', String(version))
      .attach('photos', JPEG, 'fixed.jpg')
      .expect(200);
    photoUrls.push(...resolved.body.media.map((item: { url: string }) => item.url));
    expect(resolved.body.media.map((item: { kind: string }) => item.kind).sort()).toEqual([
      'report',
      'resolution',
    ]);

    // 5. The resident and the public map both see it resolved.
    await sync();
    expect((await mine()).body.items[0].issueStatus).toBe('resolved');
    const bbox = [point.lng - 0.001, point.lat - 0.001, point.lng + 0.001, point.lat + 0.001];
    const map = await request(http)
      .get('/v1/map/issues')
      .query({ bbox: bbox.join(',') })
      .expect(200);
    expect(map.body.items).toContainEqual(
      expect.objectContaining({ id: issueId, status: 'resolved' }),
    );
  });
});
