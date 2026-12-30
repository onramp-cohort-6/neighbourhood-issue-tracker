import { Logger, type INestApplication } from '@nestjs/common';
import { getQueueToken } from '@nestjs/bullmq';
import { eq, geoPoint, mainSchema, newId, newRefCode, type MainDb } from '@nit/db';
import { createLogger } from '@nit/logging';
import { DEVICE_ID_HEADER, QUEUES, REPORT_MAX_ATTEMPTS } from '@nit/shared';
import type { Queue } from 'bullmq';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { MAIN_DB } from '../src/infra/database/database.module.js';
import { QueueMetrics } from '../src/infra/metrics/queue-metrics.js';
import { PhotoStorage } from '../src/infra/storage/photo-storage.js';
import { SEEDED, signIn, startApp } from './support/app.js';

const TOKEN = 'metrics-token-for-this-test';
const { report } = mainSchema;

describe('Request IDs and metrics (e2e)', () => {
  let app: INestApplication;
  let http: ReturnType<INestApplication['getHttpServer']>;
  const previous = process.env.METRICS_TOKEN;

  beforeAll(async () => {
    process.env.METRICS_TOKEN = TOKEN;
    app = await startApp();
    http = app.getHttpServer();
  });

  afterAll(async () => {
    if (previous === undefined) delete process.env.METRICS_TOKEN;
    else process.env.METRICS_TOKEN = previous;
    await app.close();
  });

  const metrics = async () =>
    (await request(http).get('/v1/metrics').set('Authorization', `Bearer ${TOKEN}`).expect(200))
      .text;

  /** The JSON log lines written while `work` runs, as production writes them. */
  async function logged(work: () => Promise<unknown>): Promise<Record<string, unknown>[]> {
    const lines: string[] = [];
    Logger.overrideLogger(createLogger('production'));
    const spies = [process.stdout, process.stderr].map((stream) =>
      vi.spyOn(stream, 'write').mockImplementation((chunk) => {
        lines.push(String(chunk));
        return true;
      }),
    );
    try {
      await work();
      // The request's line is written once the connection has the whole answer.
      await new Promise((resolve) => setTimeout(resolve, 50));
    } finally {
      for (const spy of spies) spy.mockRestore();
      Logger.overrideLogger(false);
    }
    return lines.filter((line) => line.startsWith('{')).map((line) => JSON.parse(line));
  }

  it('logs each request with its ID and error code, and never the query', async () => {
    let id = '';
    const lines = await logged(async () => {
      const response = await request(http).get('/v1/map/nearby?lat=33.98765&lng=oops').expect(400);
      id = response.headers['x-request-id'] as string;
    });
    const line = lines.find((entry) => entry.context === 'HTTP');
    expect(line).toMatchObject({ requestId: id });
    expect(line?.message).toMatch(/^GET \/v1\/map\/nearby -> 400 VALIDATION_FAILED in \d+ ms$/);
    expect(JSON.stringify(lines)).not.toContain('33.98765');
  });

  it('does not log health checks', async () => {
    expect(await logged(() => request(http).get('/v1/health').expect(200))).toEqual([]);
  });

  it('hands the request ID to the job an uploaded report starts', async () => {
    const mainDb = app.get<MainDb>(MAIN_DB);
    const queue = app.get<Queue>(getQueueToken(QUEUES.reportProcessing));
    const add = vi.spyOn(queue, 'add');
    const device = await request(http).post('/v1/devices').expect(201);
    const png = Buffer.from(
      'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==',
      'base64',
    );
    const sent = await request(http)
      .post('/v1/reports')
      .set(DEVICE_ID_HEADER, device.body.deviceId)
      .field('lat', '33.98')
      .field('lng', '35.63')
      .attach('photos', png, 'a.png');
    try {
      expect(sent.status).toBeLessThan(300);
      expect(add.mock.calls[0]?.[1]).toMatchObject({ requestId: sent.headers['x-request-id'] });
    } finally {
      const jobs = await Promise.all(add.mock.results.map((result) => result.value));
      add.mockRestore();
      for (const job of jobs) await job?.remove().catch(() => undefined);
      const reportId = jobs[0]?.data.reportId as string | undefined;
      if (reportId) {
        const [row] = await mainDb.select().from(report).where(eq(report.id, reportId));
        await mainDb.delete(report).where(eq(report.id, reportId));
        if (row) await app.get(PhotoStorage).remove(row.photos.map((photo) => photo.path));
      }
    }
  });

  it('counts requests by route pattern and status, never by real path', async () => {
    await request(http).get('/v1/issues/iss_01jf3k8q2m7x9v4t6r1p0s5n8b').expect(404);
    await request(http).get('/v1/does-not-exist').expect(404);
    const text = await metrics();
    expect(text).toMatch(
      /http_request_duration_seconds_count\{[^}]*route="\/v1\/issues\/:issueId"[^}]*status="404"[^}]*\} 1/,
    );
    expect(text).toMatch(/_count\{[^}]*route="unmatched"[^}]*status="404"[^}]*\} 1/);
    expect(text).not.toContain('iss_01jf3k8q2m7x9v4t6r1p0s5n8b');
    expect(text).not.toContain('does-not-exist');
  });

  it('shows the backlog of every queue the worker processes', async () => {
    const text = await metrics();
    expect(text).toContain('queue_metrics_up 1');
    for (const queue of [
      'report-processing',
      'media',
      'index-sync',
      'translation',
      'sla',
      'cleanup',
    ]) {
      expect(text).toMatch(new RegExp(`queue_jobs\\{queue="${queue}",state="waiting"\\} \\d+`));
    }
  });

  it('still answers, and says so, when the queues cannot be read', async () => {
    const [queue] = (app.get(QueueMetrics) as unknown as { queues: Queue[] }).queues;
    const spy = vi.spyOn(queue!, 'getJobCounts').mockRejectedValueOnce(new Error('redis down'));
    const text = await metrics();
    spy.mockRestore();
    expect(text).toContain('queue_metrics_up 0');
    expect(text).not.toMatch(/^queue_jobs\{/m);
    expect(await metrics()).toContain('queue_metrics_up 1');
  });

  it('counts the reports that were given up on, for monitoring and on the admin overview', async () => {
    const mainDb = app.get<MainDb>(MAIN_DB);
    const admin = (await signIn(app, SEEDED.admin)).accessToken;
    const onOverview = async () =>
      (
        await request(http)
          .get('/v1/admin/overview')
          .set('Authorization', `Bearer ${admin}`)
          .expect(200)
      ).body.givenUpReports as number;
    const inMetrics = async () => Number(/^reports_given_up (\d+)$/m.exec(await metrics())?.[1]);

    const before = await onOverview();
    expect(await inMetrics()).toBe(before);

    // A report still waiting after its last round.
    const id = newId('report');
    await mainDb.insert(report).values({
      id,
      refCode: newRefCode(),
      deviceKey: `test-${id}`,
      municipalityId: 'mun_demo',
      location: geoPoint({ lat: 33.98, lng: 35.63 }),
      locale: 'en',
      photos: [{ path: `test/${id}.jpg`, contentType: 'image/jpeg', bytes: 1 }],
      attempts: REPORT_MAX_ATTEMPTS,
    });
    try {
      expect(await onOverview()).toBe(before + 1);
      expect(await inMetrics()).toBe(before + 1);
    } finally {
      await mainDb.delete(report).where(eq(report.id, id));
    }
  });

  it('still answers, without that count, when the main database cannot be read', async () => {
    const spy = vi.spyOn(app.get<MainDb>(MAIN_DB), 'select').mockImplementationOnce(() => {
      throw new Error('database down');
    });
    const text = await metrics();
    spy.mockRestore();
    expect(text).not.toMatch(/^reports_given_up \d/m);
    expect(text).toContain('queue_metrics_up 1');
    expect(await metrics()).toMatch(/^reports_given_up \d+$/m);
  });

  it('is closed to everyone without the metrics token, staff included', async () => {
    await request(http).get('/v1/metrics').expect(401);
    const admin = await signIn(app, SEEDED.admin);
    await request(http)
      .get('/v1/metrics')
      .set('Authorization', `Bearer ${admin.accessToken}`)
      .expect(401);
  });
});
