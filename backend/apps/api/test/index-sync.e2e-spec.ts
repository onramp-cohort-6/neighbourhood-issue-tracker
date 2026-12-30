import type { INestApplication } from '@nestjs/common';
import {
  ISSUE_CHANGED_TOPIC,
  TenantDbProvider,
  and,
  eq,
  inArray,
  mainSchema,
  municipalitySchema,
  syncIssueIndex,
  type IssueSnapshot,
  type MainDb,
  type MunicipalityDb,
} from '@nit/db';
import { QUEUES, indexSyncJobOptions, redisConnection } from '@nit/shared';
import { Queue, Worker } from 'bullmq';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { ENV, type Env } from '../src/config/env.js';
import { MAIN_DB } from '../src/infra/database/database.module.js';
import { JobQueue } from '../src/infra/queue/job-queue.js';
import { startApp } from './support/app.js';

const { issueIndex } = mainSchema;
const { outbox } = municipalitySchema;
const MUNICIPALITY = 'mun_demo';

describe('Issue index sync (e2e)', () => {
  let app: INestApplication;
  let mainDb: MainDb;
  let db: MunicipalityDb;
  let queue: Queue;
  const run = Date.now().toString(36);
  const good = `iss_e2egood${run}`;
  const bad = `iss_e2ebad${run}`;

  const snapshot = (id: string, category: string): IssueSnapshot => ({
    id,
    refCode: `E2E-${id.slice(-6).toUpperCase()}`,
    status: 'reported',
    category: category as IssueSnapshot['category'],
    severity: 'medium',
    title: { en: 'Sync test', ar: null, fr: null, i18n: {} },
    lat: 33.98,
    lng: 35.63,
    upvoteCount: 0,
    needsReview: false,
    reportedAt: new Date().toISOString(),
    resolvedAt: null,
    updatedAt: new Date().toISOString(),
    version: 1,
  });

  beforeAll(async () => {
    app = await startApp();
    mainDb = app.get(MAIN_DB);
    db = await app.get(TenantDbProvider).forMunicipality(MUNICIPALITY);
    const connection = redisConnection(app.get<Env>(ENV).REDIS_URL);
    queue = new Queue(QUEUES.indexSync, { connection });
  });

  afterAll(async () => {
    await db.delete(outbox).where(inArray(outbox.aggregateId, [good, bad]));
    await mainDb.delete(issueIndex).where(inArray(issueIndex.issueId, [good, bad]));
    await queue.close();
    await app.close();
  });

  it('queues a burst of sync requests as one job', async () => {
    // No worker runs here, and no other test asks for a sync of this municipality.
    const municipalityId = `mun_sync_test_${run}`;
    const jobs = app.get(JobQueue);
    await jobs.requestIndexSync(municipalityId);
    await jobs.requestIndexSync(municipalityId);
    const queued = (await queue.getJobs(['waiting', 'delayed'])).filter(
      (job) => job.data.municipalityId === municipalityId,
    );
    expect(queued).toHaveLength(1);
    await queued[0]!.remove();
  });

  it('gives a change its own sync when the one before has already started', async () => {
    // A queue and a worker of this test's own, with the options every sync job is added with.
    const name = `index-sync-test-${run}`;
    const connection = redisConnection(app.get<Env>(ENV).REDIS_URL);
    const scratch = new Queue(name, { connection });
    const started: number[] = [];
    const worker = new Worker(name, async (job) => void started.push(job.data.n as number), {
      connection,
    });
    try {
      const options = indexSyncJobOptions(`mun_sync_test_${run}`);
      await scratch.add('sync', { n: 1 }, options);
      await vi.waitFor(() => expect(started).toEqual([1]), { timeout: 5_000, interval: 20 });
      // The first sync has read what was saved until now. A change saved from here on must
      // not be told "a sync is already on its way": it waited for the 30 s sweep.
      await scratch.add('sync', { n: 2 }, options);
      await vi.waitFor(() => expect(started).toEqual([1, 2]), { timeout: 5_000, interval: 20 });
    } finally {
      await worker.close();
      await scratch.obliterate({ force: true });
      await scratch.close();
    }
  });

  it('copies the rest of a batch when the index refuses one issue', async () => {
    // A category the main database does not accept yet, e.g. added on one side first.
    await db.insert(outbox).values([
      {
        topic: ISSUE_CHANGED_TOPIC,
        aggregateId: bad,
        payload: snapshot(bad, 'not_a_category') as unknown as Record<string, unknown>,
      },
      {
        topic: ISSUE_CHANGED_TOPIC,
        aggregateId: good,
        payload: snapshot(good, 'pothole') as unknown as Record<string, unknown>,
      },
    ]);

    const result = await syncIssueIndex({ mainDb, tenantDb: db, municipalityId: MUNICIPALITY });

    expect(result.failed).toEqual([bad]);
    const indexed = await mainDb
      .select({ id: issueIndex.issueId })
      .from(issueIndex)
      .where(
        and(eq(issueIndex.municipalityId, MUNICIPALITY), inArray(issueIndex.issueId, [good, bad])),
      );
    expect(indexed.map((row) => row.id)).toEqual([good]);

    const pending = await db
      .select({ id: outbox.aggregateId, publishedAt: outbox.publishedAt })
      .from(outbox)
      .where(inArray(outbox.aggregateId, [good, bad]));
    expect(pending.find((row) => row.id === good)?.publishedAt).not.toBeNull();
    // The refused one waits for the next run instead of being lost.
    expect(pending.find((row) => row.id === bad)?.publishedAt).toBeNull();
  });
});
