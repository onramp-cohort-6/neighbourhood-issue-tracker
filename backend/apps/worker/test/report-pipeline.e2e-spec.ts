import 'reflect-metadata';
import { Test, type TestingModule } from '@nestjs/testing';
import {
  ISSUE_CHANGED_TOPIC,
  TenantDbProvider,
  asc,
  eq,
  geoPoint,
  inArray,
  loadIssueSnapshot,
  mainSchema,
  municipalitySchema,
  newId,
  newRefCode,
  syncIssueIndex,
  type MainDb,
  type MunicipalityDb,
  findDuplicateCandidate,
} from '@nit/db';
import type { CivicAI, IssueCategory } from '@nit/shared';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { CIVIC_AI, FakeCivicAI } from '../src/ai/fake-civic-ai.js';
import { InfraModule, MAIN_DB } from '../src/infra/infra.module.js';
import { ReportPipeline } from '../src/reports/report-pipeline.js';

const { report, issueIndex } = mainSchema;
const { issue, issueEvent, issueReport, outbox } = municipalitySchema;
const MUNICIPALITY = 'mun_demo';

// A random spot inside the demo boundary.
function randomPointInDemo() {
  return { lat: 33.962 + Math.random() * 0.035, lng: 35.602 + Math.random() * 0.055 };
}

/** About `meters` north of a point. */
function north(point: { lat: number; lng: number }, meters: number) {
  return { lat: point.lat + meters / 111_320, lng: point.lng };
}

describe('Report pipeline and index sync (e2e)', () => {
  let moduleRef: TestingModule;
  let pipeline: ReportPipeline;
  let mainDb: MainDb;
  let tenantDb: MunicipalityDb;
  const reportIds: string[] = [];
  const issueIds = new Set<string>();

  beforeAll(async () => {
    moduleRef = await Test.createTestingModule({
      imports: [InfraModule],
      providers: [{ provide: CIVIC_AI, useClass: FakeCivicAI }, ReportPipeline],
    }).compile();
    pipeline = moduleRef.get(ReportPipeline);
    mainDb = moduleRef.get(MAIN_DB);
    tenantDb = await moduleRef.get(TenantDbProvider).forMunicipality(MUNICIPALITY);
  });

  afterAll(async () => {
    const ids = [...issueIds];
    if (ids.length > 0) {
      await tenantDb.delete(outbox).where(inArray(outbox.aggregateId, ids));
      await tenantDb.delete(issue).where(inArray(issue.id, ids));
      await mainDb.delete(issueIndex).where(inArray(issueIndex.issueId, ids));
    }
    if (reportIds.length > 0) await mainDb.delete(report).where(inArray(report.id, reportIds));
    await moduleRef.close();
  });

  /**
   * A random spot with no open issue of the category near it (seeded or from another test),
   * nor at the given distances north of it: a report there would join that issue.
   */
  async function freePoint(category: IssueCategory, alsoNorth: readonly number[] = []) {
    for (let tries = 0; tries < 50; tries += 1) {
      const point = randomPointInDemo();
      const taken = await Promise.all(
        [0, ...alsoNorth].map((meters) =>
          findDuplicateCandidate(tenantDb, { category, location: north(point, meters) }),
        ),
      );
      if (taken.every((id) => id === null)) return point;
    }
    throw new Error(`No free spot for a ${category} report in the demo municipality`);
  }

  async function submit(input: {
    point: { lat: number; lng: number };
    description?: string;
    municipalityId?: string | null;
  }): Promise<string> {
    const id = newId('report');
    await mainDb.insert(report).values({
      id,
      refCode: newRefCode(),
      deviceKey: `test-${id}`,
      municipalityId: input.municipalityId === undefined ? MUNICIPALITY : input.municipalityId,
      location: geoPoint(input.point),
      description: input.description ?? null,
      locale: 'en',
      photos: [{ path: `test/${id}.jpg`, contentType: 'image/jpeg', bytes: 1 }],
    });
    reportIds.push(id);
    return id;
  }

  async function run(reportId: string) {
    const outcome = await pipeline.process(reportId);
    if ('issueId' in outcome) issueIds.add(outcome.issueId);
    return outcome;
  }

  it('creates an issue, classified and routed to the matching field role', async () => {
    const reportId = await submit({
      point: await freePoint('pothole'),
      description: 'Huge pothole here',
    });

    const outcome = await run(reportId);

    expect(outcome).toMatchObject({ result: 'created', municipalityId: MUNICIPALITY });
    const issueId = (outcome as { issueId: string }).issueId;
    const [row] = await tenantDb.select().from(issue).where(eq(issue.id, issueId));
    expect(row).toMatchObject({ status: 'reported', category: 'pothole', needsReview: false });
    expect(row?.fieldRoleId).not.toBeNull();

    const [stored] = await mainDb.select().from(report).where(eq(report.id, reportId));
    expect(stored).toMatchObject({ status: 'routed', issueId, attempts: 1, lastError: null });
  });

  it('keeps the hazards the AI saw, scores them, and flags a report that gives orders', async () => {
    const ai = moduleRef.get<CivicAI>(CIVIC_AI);
    const analysis = {
      ok: true as const,
      valid: true,
      category: 'streetlight' as const,
      severity: 'low' as const,
      title: { en: 'Exposed wires on a lamp post' },
      description: null,
      confidence: 0.9,
      hazards: ['electrical' as const],
      meta: { model: 'test-model', promptVersion: 'v9', latencyMs: 12 },
    };
    const spy = vi.spyOn(ai, 'analyzeReport');

    spy.mockResolvedValueOnce(analysis);
    const plain = await run(await submit({ point: await freePoint('streetlight') }));
    spy.mockResolvedValueOnce({ ...analysis, hazards: [], instructionsInInput: true });
    const ordered = await run(await submit({ point: await freePoint('streetlight') }));
    spy.mockRestore();

    const plainId = (plain as { issueId: string }).issueId;
    const [row] = await tenantDb.select().from(issue).where(eq(issue.id, plainId));
    // A low severity alone scores 10; a hazard that can kill lifts it to the floor.
    expect(row).toMatchObject({ hazards: ['electrical'], priorityScore: 90, needsReview: false });
    const events = await tenantDb
      .select()
      .from(issueEvent)
      .where(eq(issueEvent.issueId, plainId))
      .orderBy(asc(issueEvent.id));
    expect(events[1]?.data).toMatchObject({
      hazards: ['electrical'],
      ai: { model: 'test-model', promptVersion: 'v9' },
    });

    const orderedId = (ordered as { issueId: string }).issueId;
    const [flagged] = await tenantDb.select().from(issue).where(eq(issue.id, orderedId));
    expect(flagged).toMatchObject({ needsReview: true, status: 'reported' });
    const [, classified] = await tenantDb
      .select()
      .from(issueEvent)
      .where(eq(issueEvent.issueId, orderedId))
      .orderBy(asc(issueEvent.id));
    expect(classified?.data).toMatchObject({ reason: 'INSTRUCTIONS_IN_INPUT' });
  });

  it('never adds a report that gives orders to another issue, where nobody would look at it', async () => {
    const point = await freePoint('garbage', [20]);
    const first = await run(await submit({ point, description: 'Garbage everywhere' }));
    const spy = vi.spyOn(moduleRef.get<CivicAI>(CIVIC_AI), 'analyzeReport').mockResolvedValueOnce({
      ok: true,
      valid: true,
      category: 'garbage',
      severity: 'low',
      title: { en: 'Garbage' },
      description: null,
      confidence: 0.3,
      instructionsInInput: true,
    });
    const second = await run(await submit({ point: north(point, 20), description: 'Garbage' }));
    spy.mockRestore();

    expect(second).toMatchObject({ result: 'created' });
    const { issueId } = second as { issueId: string };
    expect(issueId).not.toBe((first as { issueId: string }).issueId);
    const [row] = await tenantDb.select().from(issue).where(eq(issue.id, issueId));
    expect(row).toMatchObject({ needsReview: true, status: 'reported' });
  });

  it('adds a nearby report of the same thing as an upvote, not a new issue', async () => {
    const point = await freePoint('garbage', [400]);
    const first = await run(await submit({ point, description: 'Garbage everywhere' }));
    const second = await run(await submit({ point: north(point, 60), description: 'Trash pile' }));
    const far = await run(await submit({ point: north(point, 400), description: 'Garbage again' }));

    expect(second).toMatchObject({
      result: 'upvoted',
      issueId: (first as { issueId: string }).issueId,
    });
    expect(far).toMatchObject({ result: 'created' });
    const [row] = await tenantDb
      .select({ upvoteCount: issue.upvoteCount, version: issue.version })
      .from(issue)
      .where(eq(issue.id, (first as { issueId: string }).issueId));
    expect(row).toEqual({ upvoteCount: 1, version: 2 });
  });

  it('is safe to run twice for the same report', async () => {
    const point = await freePoint('streetlight');
    const reportId = await submit({ point, description: 'Street light is off' });
    const first = await run(reportId);

    // As if the job ran again after a crash, and the AI now answers differently: the
    // report must stay linked to the issue it was saved into.
    await mainDb
      .update(report)
      .set({ status: 'received', description: 'Garbage pile' })
      .where(eq(report.id, reportId));
    const again = await pipeline.process(reportId);

    expect(again).toEqual({ ...first });
    const [stored] = await mainDb.select().from(report).where(eq(report.id, reportId));
    expect(stored?.issueId).toBe((first as { issueId: string }).issueId);
    const links = await tenantDb
      .select()
      .from(issueReport)
      .where(eq(issueReport.reportId, reportId));
    expect(links).toHaveLength(1);
    expect(await pipeline.process(reportId)).toEqual({
      result: 'skipped',
      reason: 'already_processed',
    });
  });

  it('records a report the AI rejects as a rejected issue with its reason', async () => {
    const outcome = await run(
      await submit({ point: randomPointInDemo(), description: 'spam spam' }),
    );

    expect(outcome).toMatchObject({ result: 'rejected' });
    const issueId = (outcome as { issueId: string }).issueId;
    const events = await tenantDb
      .select()
      .from(issueEvent)
      .where(eq(issueEvent.issueId, issueId))
      .orderBy(asc(issueEvent.id));
    expect(events.map((event) => event.type)).toEqual(['created', 'status_changed']);
    expect(events[1]).toMatchObject({ toStatus: 'rejected', actorType: 'system', note: null });
    // A code the apps translate, never English text stored in the history.
    expect(events[1]?.data).toMatchObject({ reason: 'NOT_CIVIC' });
  });

  it('leaves a report outside every municipality in the unassigned pool', async () => {
    const reportId = await submit({ point: { lat: 33.5, lng: 35.5 }, municipalityId: null });

    expect(await run(reportId)).toEqual({ result: 'unassigned' });
    const [stored] = await mainDb.select().from(report).where(eq(report.id, reportId));
    expect(stored?.status).toBe('unassigned');
  });

  it('copies every change to the issue index, newest version winning', async () => {
    const point = await freePoint('water_leak');
    const created = await run(await submit({ point, description: 'Water leak from a pipe' }));
    const issueId = (created as { issueId: string }).issueId;
    await run(await submit({ point: north(point, 20), description: 'water leaking' }));

    const result = await syncIssueIndex({ mainDb, tenantDb, municipalityId: MUNICIPALITY });

    expect(result.published).toBeGreaterThanOrEqual(2);
    const [indexed] = await mainDb.select().from(issueIndex).where(eq(issueIndex.issueId, issueId));
    expect(indexed).toMatchObject({
      municipalityId: MUNICIPALITY,
      status: 'reported',
      category: 'water_leak',
      upvoteCount: 1,
      sourceVersion: 2,
    });
    const pending = await tenantDb
      .select({ id: outbox.id })
      .from(outbox)
      .where(eq(outbox.aggregateId, issueId));
    expect(pending.length).toBe(2);

    // Replaying an older change (as after a crash) never moves the index backwards.
    const current = await loadIssueSnapshot(tenantDb, issueId);
    await tenantDb.insert(outbox).values({
      topic: ISSUE_CHANGED_TOPIC,
      aggregateId: issueId,
      payload: { ...current, version: 1, upvoteCount: 0 },
    });
    await syncIssueIndex({ mainDb, tenantDb, municipalityId: MUNICIPALITY });
    const [after] = await mainDb.select().from(issueIndex).where(eq(issueIndex.issueId, issueId));
    expect(after).toMatchObject({ upvoteCount: 1, sourceVersion: 2 });
  });
});
