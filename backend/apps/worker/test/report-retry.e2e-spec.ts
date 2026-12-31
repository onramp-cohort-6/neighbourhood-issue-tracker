import 'reflect-metadata';
import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { getQueueToken } from '@nestjs/bullmq';
import { Test, type TestingModule } from '@nestjs/testing';
import {
  TenantDbProvider,
  asc,
  eq,
  findDuplicateCandidate,
  geoPoint,
  inArray,
  loadRootEnv,
  mainSchema,
  municipalitySchema,
  newId,
  newRefCode,
  type MainDb,
  type MunicipalityDb,
} from '@nit/db';
import { QUEUES, redisConnection } from '@nit/shared';
import { Queue, QueueEvents, Worker } from 'bullmq';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { CIVIC_AI } from '../src/ai/fake-civic-ai.js';
import { HttpCivicAI } from '../src/ai/http-civic-ai.js';
import { ENV, parseEnv, type Env } from '../src/config/env.js';
import { InfraModule, MAIN_DB } from '../src/infra/infra.module.js';
import { MunicipalitiesRepository } from '../src/municipalities/municipalities.repository.js';
import { ReportProcessingProcessor } from '../src/processors/report-processing.processor.js';
import { ReanalysisService } from '../src/reports/reanalysis.service.js';
import { ReportPipeline } from '../src/reports/report-pipeline.js';

const { report, issueIndex } = mainSchema;
const { issue, issueEvent, issueReport, outbox } = municipalitySchema;
const MUNICIPALITY = 'mun_demo';
/** Three attempts as in production, without its seconds of backoff. */
const JOB_OPTIONS = { attempts: 3, backoff: { type: 'fixed', delay: 50 } } as const;

const ANALYSIS = {
  valid: true,
  category: 'pothole',
  severity: 'medium',
  title: { en: 'Pothole', ar: 'حفرة في الطريق', fr: 'Nid-de-poule' },
  description: null,
  confidence: 0.99,
};

/**
 * The whole way of one report: a real queue and a real BullMQ worker run the processor,
 * which asks a stand-in AI service over HTTP and writes to the real databases.
 */
describe('A report whose analysis fails for a moment (e2e)', () => {
  let ai: Server;
  /** The statuses of the next answers of /analyze-report; 200 once it is empty. */
  let statuses: number[] = [];
  let analyses = 0;
  let moduleRef: TestingModule;
  let mainDb: MainDb;
  let tenantDb: MunicipalityDb;
  let queues: Queue[];
  let reports: Queue;
  let events: QueueEvents;
  let worker: Worker;
  const reportIds: string[] = [];
  const issueIds = new Set<string>();

  beforeAll(async () => {
    ai = createServer((req, res) => {
      req.resume();
      req.on('end', () => {
        const send = (status: number, body: unknown) => {
          res.writeHead(status, { 'Content-Type': 'application/json' });
          res.end(JSON.stringify(body));
        };
        if (req.url === '/v1/analyze-report') {
          analyses += 1;
          const status = statuses.shift() ?? 200;
          send(status, status === 200 ? ANALYSIS : { error: { code: 'BUSY' } });
        } else if (req.url === '/v1/match-field-role') send(200, { fieldRoleId: null });
        else send(404, { error: { code: 'NOT_FOUND' } });
      });
    });
    await new Promise<void>((resolve) => ai.listen(0, '127.0.0.1', resolve));
    const { port } = ai.address() as AddressInfo;

    loadRootEnv();
    // Queues of this run only: the development queues are not touched.
    const redis = {
      connection: redisConnection(parseEnv().REDIS_URL),
      prefix: `test-${newId('report')}`,
    };
    queues = [
      QUEUES.reportProcessing,
      QUEUES.indexSync,
      QUEUES.translation,
      QUEUES.notifications,
    ].map((name) => new Queue(name, redis));
    reports = queues[0] as Queue;

    moduleRef = await Test.createTestingModule({
      imports: [InfraModule],
      providers: [
        {
          provide: CIVIC_AI,
          inject: [ENV],
          useFactory: (env: Env) =>
            new HttpCivicAI({
              ...env,
              CIVIC_AI_URL: `http://127.0.0.1:${port}/v1`,
              CIVIC_AI_TOKEN: 'ai-test-token-0123456789',
            }),
        },
        ReportPipeline,
        ReanalysisService,
        MunicipalitiesRepository,
        ReportProcessingProcessor,
        ...queues.map((queue) => ({ provide: getQueueToken(queue.name), useValue: queue })),
      ],
    }).compile();
    mainDb = moduleRef.get(MAIN_DB);
    tenantDb = await moduleRef.get(TenantDbProvider).forMunicipality(MUNICIPALITY);

    const processor = moduleRef.get(ReportProcessingProcessor);
    events = new QueueEvents(QUEUES.reportProcessing, redis);
    await events.waitUntilReady();
    worker = new Worker(QUEUES.reportProcessing, (job) => processor.process(job), redis);
  });

  afterAll(async () => {
    await worker.close();
    await events.close();
    for (const queue of queues) {
      await queue.obliterate({ force: true });
      await queue.close();
    }
    const ids = [...issueIds];
    if (ids.length > 0) {
      await tenantDb.delete(outbox).where(inArray(outbox.aggregateId, ids));
      await tenantDb.delete(issue).where(inArray(issue.id, ids));
      await mainDb.delete(issueIndex).where(inArray(issueIndex.issueId, ids));
    }
    if (reportIds.length > 0) await mainDb.delete(report).where(inArray(report.id, reportIds));
    await moduleRef.close();
    await new Promise<void>((resolve) => ai.close(() => resolve()));
  });

  beforeEach(() => {
    statuses = [];
    analyses = 0;
  });

  /** A random spot of the demo municipality with no open pothole near it. */
  async function freePoint() {
    for (let tries = 0; tries < 50; tries += 1) {
      const location = { lat: 33.962 + Math.random() * 0.035, lng: 35.602 + Math.random() * 0.055 };
      if ((await findDuplicateCandidate(tenantDb, { category: 'pothole', location })) === null) {
        return location;
      }
    }
    throw new Error('No free spot for a pothole report in the demo municipality');
  }

  /** Stores a report, runs its job to the end, and returns what the databases hold. */
  async function process() {
    const id = newId('report');
    await mainDb.insert(report).values({
      id,
      refCode: newRefCode(),
      deviceKey: `test-${id}`,
      municipalityId: MUNICIPALITY,
      location: geoPoint(await freePoint()),
      description: 'A hole in the road',
      locale: 'en',
      photos: [{ path: `test/${id}.jpg`, contentType: 'image/jpeg', bytes: 1 }],
    });
    reportIds.push(id);

    const job = await reports.add('process', { reportId: id }, JOB_OPTIONS);
    await job.waitUntilFinished(events, 25_000);

    const links = await tenantDb.select().from(issueReport).where(eq(issueReport.reportId, id));
    for (const link of links) issueIds.add(link.issueId);
    const issueId = links[0]?.issueId ?? '';
    const [created] = await tenantDb.select().from(issue).where(eq(issue.id, issueId));
    const history = await tenantDb
      .select()
      .from(issueEvent)
      .where(eq(issueEvent.issueId, issueId))
      .orderBy(asc(issueEvent.id));
    const [stored] = await mainDb.select().from(report).where(eq(report.id, id));
    return { links, issue: created, history, report: stored };
  }

  const failure = (history: { data: unknown }[]) =>
    history.find(
      (entry) => (entry.data as { reason?: string } | null)?.reason === 'CLASSIFICATION_FAILED',
    );

  it('asks again when the AI was busy, and ends with one issue, classified and not flagged', async () => {
    statuses = [503, 503];

    const result = await process();

    expect(analyses).toBe(3);
    expect(result.links).toHaveLength(1);
    expect(result.issue).toMatchObject({
      category: 'pothole',
      needsReview: false,
      heldBack: false,
    });
    expect(result.history.map((entry) => entry.type)).toContain('classified');
    expect(failure(result.history)).toBeUndefined();
    // One job, however many attempts it took.
    expect(result.report).toMatchObject({ status: 'routed', attempts: 1, lastError: null });
  });

  it('files the report for a person when the AI is down for every attempt, with the reason', async () => {
    statuses = [503, 503, 503];

    const result = await process();

    expect(analyses).toBe(3);
    expect(result.links).toHaveLength(1);
    // Nobody has checked it, neither the AI nor a person: residents do not see it yet.
    expect(result.issue).toMatchObject({ category: 'other', needsReview: true, heldBack: true });
    expect(failure(result.history)?.data).toEqual({
      reason: 'CLASSIFICATION_FAILED',
      cause: 'status 503 BUSY',
    });
    expect(result.report).toMatchObject({ status: 'routed', attempts: 1 });
  });

  it('does not ask again for a failure that another try cannot fix', async () => {
    statuses = [422];

    const result = await process();

    expect(analyses).toBe(1);
    expect(result.links).toHaveLength(1);
    expect(result.issue).toMatchObject({ category: 'other', needsReview: true });
    expect(failure(result.history)?.data).toMatchObject({ cause: 'status 422 BUSY' });
    expect(result.report).toMatchObject({ status: 'routed', attempts: 1 });
  });

  it('runs the hourly job that analyses again, in every municipality, and asks for the index', async () => {
    // The sweep itself has its own tests; here it is kept from the development data.
    const sweep = vi
      .spyOn(moduleRef.get(ReanalysisService), 'sweep')
      .mockResolvedValue({ analysed: 1, failed: 0 });
    const municipalities = await moduleRef.get(MunicipalitiesRepository).activeIds();
    // Asked for, not counted in the queue: requests within a second of each other are one job.
    const asked = vi.spyOn(queues[1] as Queue, 'add');

    const job = await reports.add('reanalyse', { reanalyse: true }, JOB_OPTIONS);
    const result = await job.waitUntilFinished(events, 25_000);

    expect(sweep).toHaveBeenCalledTimes(municipalities.length);
    expect(result).toEqual({
      analysed: municipalities.length,
      failed: 0,
      failedMunicipalities: [],
    });
    expect(asked.mock.calls.map(([, data]) => data.municipalityId).sort()).toEqual(
      [...municipalities].sort(),
    );
    vi.restoreAllMocks();
  });

  it('hands a report nobody covered to its municipality once an outline covers it, and runs it', async () => {
    const id = newId('report');
    await mainDb.insert(report).values({
      id,
      refCode: newRefCode(),
      deviceKey: `test-${id}`,
      // Unassigned when it came in; the demo outline covers the place now.
      municipalityId: null,
      status: 'unassigned',
      location: geoPoint(await freePoint()),
      description: 'A hole in the road',
      locale: 'en',
      photos: [{ path: `test/${id}.jpg`, contentType: 'image/jpeg', bytes: 1 }],
      // Sent long enough ago for its first job to be due at once.
      createdAt: new Date(Date.now() - 10 * 60_000),
    });
    reportIds.push(id);

    const job = await reports.add('sweep', { sweep: true }, JOB_OPTIONS);
    const result = await job.waitUntilFinished(events, 25_000);

    expect(result.adopted).toBeGreaterThanOrEqual(1);
    expect(result.requeued).toBeGreaterThanOrEqual(1);
    await vi.waitFor(
      async () => {
        const [stored] = await mainDb.select().from(report).where(eq(report.id, id));
        expect(stored).toMatchObject({ status: 'routed', municipalityId: MUNICIPALITY });
      },
      { timeout: 20_000, interval: 200 },
    );
    const links = await tenantDb.select().from(issueReport).where(eq(issueReport.reportId, id));
    for (const link of links) issueIds.add(link.issueId);
    expect(links).toHaveLength(1);
  });
});
