import 'reflect-metadata';
import { Test, type TestingModule } from '@nestjs/testing';
import {
  TenantDbProvider,
  asc,
  eq,
  findDuplicateCandidate,
  findIssuesToAnalyseAgain,
  geoPoint,
  inArray,
  mainSchema,
  municipalitySchema,
  newId,
  newRefCode,
  sql,
  type IssueToAnalyseAgain,
  type MainDb,
  type MunicipalityDb,
} from '@nit/db';
import {
  REANALYSIS_MAX_AGE_DAYS,
  REANALYSIS_MAX_TRIES,
  type CivicAI,
  type IssueCategory,
  type ReportAnalysis,
} from '@nit/shared';
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { CIVIC_AI, FakeCivicAI } from '../src/ai/fake-civic-ai.js';
import { InfraModule, MAIN_DB } from '../src/infra/infra.module.js';
import { ReanalysisService } from '../src/reports/reanalysis.service.js';
import { ReportPipeline } from '../src/reports/report-pipeline.js';

const { report, issueIndex } = mainSchema;
const { issue, issueEvent, outbox } = municipalitySchema;
const MUNICIPALITY = 'mun_demo';

const BUSY: ReportAnalysis = { ok: false, reason: 'status 503 BUSY', mayPass: true };

describe('Analysing again what the AI missed (e2e)', () => {
  let moduleRef: TestingModule;
  let pipeline: ReportPipeline;
  let reanalysis: ReanalysisService;
  let ai: CivicAI;
  let mainDb: MainDb;
  let db: MunicipalityDb;
  const reportIds: string[] = [];
  const issueIds: string[] = [];

  beforeAll(async () => {
    moduleRef = await Test.createTestingModule({
      imports: [InfraModule],
      providers: [{ provide: CIVIC_AI, useClass: FakeCivicAI }, ReportPipeline, ReanalysisService],
    }).compile();
    pipeline = moduleRef.get(ReportPipeline);
    reanalysis = moduleRef.get(ReanalysisService);
    ai = moduleRef.get<CivicAI>(CIVIC_AI);
    mainDb = moduleRef.get(MAIN_DB);
    db = await moduleRef.get(TenantDbProvider).forMunicipality(MUNICIPALITY);
  });

  afterEach(() => vi.restoreAllMocks());

  afterAll(async () => {
    if (issueIds.length > 0) {
      await db.delete(outbox).where(inArray(outbox.aggregateId, issueIds));
      await db.delete(issue).where(inArray(issue.id, issueIds));
      await mainDb.delete(issueIndex).where(inArray(issueIndex.issueId, issueIds));
    }
    if (reportIds.length > 0) await mainDb.delete(report).where(inArray(report.id, reportIds));
    await moduleRef.close();
  });

  /** A random spot of the demo municipality with no open issue of the category near it. */
  async function freePoint(category: IssueCategory) {
    for (let tries = 0; tries < 50; tries += 1) {
      const location = { lat: 33.962 + Math.random() * 0.035, lng: 35.602 + Math.random() * 0.055 };
      if ((await findDuplicateCandidate(db, { category, location })) === null) return location;
    }
    throw new Error(`No free spot for a ${category} report in the demo municipality`);
  }

  /** Sends a report through the pipeline and returns its issue. */
  async function reported(
    description: string,
    location: { lat: number; lng: number },
    separate = false,
  ): Promise<string> {
    const id = newId('report');
    await mainDb.insert(report).values({
      id,
      refCode: newRefCode(),
      deviceKey: `test-${id}`,
      municipalityId: MUNICIPALITY,
      location: geoPoint(location),
      description,
      locale: 'en',
      photos: [{ path: `test/${id}.jpg`, contentType: 'image/jpeg', bytes: 1 }],
      separate,
    });
    reportIds.push(id);
    const outcome = await pipeline.process(id);
    const issueId = (outcome as { issueId: string }).issueId;
    issueIds.push(issueId);
    return issueId;
  }

  /** An issue made while the AI could not be asked: `other`, flagged, with the reason. */
  async function missedByTheAi(
    description = 'Huge pothole here',
    location?: { lat: number; lng: number },
    separate = false,
  ): Promise<string> {
    vi.spyOn(ai, 'analyzeReport').mockResolvedValueOnce(BUSY);
    const issueId = await reported(description, location ?? (await freePoint('pothole')), separate);
    vi.restoreAllMocks();
    return issueId;
  }

  /** What the sweep would take, of this test's issues only. */
  async function waiting(...ids: string[]): Promise<IssueToAnalyseAgain[]> {
    const all = await findIssuesToAnalyseAgain(db, 500);
    return all.filter((candidate) => ids.includes(candidate.issueId));
  }

  const stored = async (issueId: string) =>
    (await db.select().from(issue).where(eq(issue.id, issueId)))[0];

  const history = (issueId: string) =>
    db.select().from(issueEvent).where(eq(issueEvent.issueId, issueId)).orderBy(asc(issueEvent.id));

  const failureNote = async (issueId: string) =>
    (await history(issueId)).find((entry) => entry.data.reason === 'CLASSIFICATION_FAILED')?.data;

  it('classifies and routes the issue once the AI answers, and writes it in the history', async () => {
    const issueId = await missedByTheAi();
    const before = await stored(issueId);
    expect(before).toMatchObject({
      category: 'other',
      needsReview: true,
      heldBack: true,
      fieldRoleId: null,
    });
    // The placeholder counts as machine-written, so a title staff write replaces it all.
    expect([...(before?.titleMt ?? [])].sort()).toEqual(['ar', 'en', 'fr']);
    const candidates = await waiting(issueId);
    expect(candidates).toHaveLength(1);

    expect(await reanalysis.sweep(db, candidates)).toMatchObject({ analysed: 1, failed: 0 });

    const after = await stored(issueId);
    expect(after).toMatchObject({
      status: 'reported',
      category: 'pothole',
      needsReview: false,
      // Checked by the AI now: residents may see it.
      heldBack: false,
      titleEn: 'Pothole',
      version: (before?.version ?? 0) + 1,
    });
    expect(after?.fieldRoleId).not.toBeNull();
    const entries = await history(issueId);
    expect(entries.at(-2)).toMatchObject({ type: 'classified', actorType: 'system' });
    expect(entries.at(-2)?.data).toMatchObject({ category: 'pothole', reanalysed: true });
    // The team it was given, and what chose it: here the municipality's own list.
    expect(entries.at(-1)).toMatchObject({ type: 'assigned', actorType: 'system' });
    expect(entries.at(-1)?.data).toMatchObject({
      fieldRoleId: after?.fieldRoleId,
      matchedBy: 'rule',
    });
    // The index must hear of it.
    const changes = await db.select().from(outbox).where(eq(outbox.aggregateId, issueId));
    expect(changes.length).toBeGreaterThanOrEqual(2);
    // Done: the next sweep leaves it alone.
    expect(await waiting(issueId)).toHaveLength(0);
  });

  it('leaves alone an issue staff have touched, also when they do so while the AI answers', async () => {
    // Any act of a person counts, not only a correction of the category: here a manager
    // gave the issue to a team.
    const taken = await missedByTheAi();
    expect(await waiting(taken)).toHaveLength(1);
    await db.insert(issueEvent).values({
      issueId: taken,
      type: 'assigned',
      actorType: 'staff',
      actorId: 'acc_test',
    });
    expect(await waiting(taken)).toHaveLength(0);

    // Taken by the sweep, then changed by staff before the answer is written.
    const raced = await missedByTheAi();
    const [candidate] = await waiting(raced);
    await db
      .update(issue)
      .set({ category: 'garbage', needsReview: false, version: sql`${issue.version} + 1` })
      .where(eq(issue.id, raced));

    expect(await reanalysis.sweep(db, [candidate as IssueToAnalyseAgain])).toMatchObject({
      analysed: 0,
    });
    expect(await stored(raced)).toMatchObject({ category: 'garbage', needsReview: false });
    expect((await history(raced)).some((entry) => entry.type === 'classified')).toBe(false);
  });

  it('never merges: an open issue it may duplicate becomes a suggestion for a manager', async () => {
    const point = await freePoint('pothole');
    const first = await reported('Huge pothole here', point);
    const issueId = await missedByTheAi('Another pothole, same place', point);
    const firstBefore = await stored(first);

    await reanalysis.sweep(db, await waiting(issueId));

    expect(await stored(issueId)).toMatchObject({ status: 'reported', category: 'pothole' });
    // The other issue got nothing: no upvote, no change at all.
    expect(await stored(first)).toEqual(firstBefore);
    const note = (await history(issueId)).find(
      (entry) => entry.data.reason === 'POSSIBLE_DUPLICATE',
    );
    expect(note?.data).toMatchObject({ possibleDuplicateOf: first });
    expect(note?.data).not.toHaveProperty('residentSaysDifferent');
  });

  it('leaves it to a person when the resident said it is not the issue nearby', async () => {
    const point = await freePoint('pothole');
    const first = await reported('Huge pothole here', point);
    const issueId = await missedByTheAi('Another pothole, not that one', point, true);

    await reanalysis.sweep(db, await waiting(issueId));

    // Analysed, so residents see it, and still in the review list.
    expect(await stored(issueId)).toMatchObject({
      category: 'pothole',
      needsReview: true,
      heldBack: false,
    });
    const note = (await history(issueId)).find(
      (entry) => entry.data.reason === 'POSSIBLE_DUPLICATE',
    );
    expect(note?.data).toMatchObject({ possibleDuplicateOf: first, residentSaysDifferent: true });
  });

  it('never rejects: what the AI now calls not a civic issue stays with a person', async () => {
    const issueId = await missedByTheAi('spam spam');

    await reanalysis.sweep(db, await waiting(issueId));

    expect(await stored(issueId)).toMatchObject({
      status: 'reported',
      needsReview: true,
      heldBack: true,
    });
    expect((await history(issueId)).at(-1)?.data).toMatchObject({
      reason: 'NOT_CIVIC',
      valid: false,
      reanalysed: true,
    });
  });

  it("counts a failure that is the issue's own, three at most, and goes on to the next", async () => {
    const broken = await missedByTheAi();
    const first = await missedByTheAi();
    const second = await missedByTheAi();
    const analyze = vi.spyOn(ai, 'analyzeReport');

    for (let run = 1; run <= REANALYSIS_MAX_TRIES; run += 1) {
      analyze.mockResolvedValueOnce({ ok: false, reason: 'status 422 PHOTO_UNUSABLE' });
      const result = await reanalysis.sweep(db, await waiting(broken));
      expect(result).toMatchObject({ analysed: 0, failed: 1 });
      expect(await failureNote(broken)).toMatchObject({
        reason: 'CLASSIFICATION_FAILED',
        tries: run,
        cause: 'status 422 PHOTO_UNUSABLE',
      });
    }
    // Given up on: staff have had it in their review list all along.
    expect(await waiting(broken)).toHaveLength(0);

    // In one run: the AI fails on the first, and the second is still analysed.
    analyze.mockResolvedValueOnce({ ok: false, reason: 'status 502 BAD_MODEL_OUTPUT' });
    expect(await reanalysis.sweep(db, await waiting(first, second))).toMatchObject({
      analysed: 1,
      failed: 1,
    });
    expect(await failureNote(first)).toMatchObject({ tries: 1 });
    expect(await stored(second)).toMatchObject({ category: 'pothole' });
  });

  it('stops the run, and counts nothing, when the whole service is down or out of budget', async () => {
    const first = await missedByTheAi();
    const second = await missedByTheAi();
    const candidates = await waiting(first, second);
    const analyze = vi.spyOn(ai, 'analyzeReport');

    for (const reason of [
      'status 503 BUSY',
      'status 429 BUDGET_REACHED',
      'TypeError ECONNREFUSED',
    ]) {
      analyze.mockClear();
      analyze.mockResolvedValueOnce({ ok: false, reason, mayPass: true });
      expect(await reanalysis.sweep(db, candidates)).toMatchObject({
        analysed: 0,
        failed: 0,
        stopped: reason,
      });
      expect(analyze).toHaveBeenCalledTimes(1);
    }
    expect(await failureNote(first)).not.toHaveProperty('tries');
    expect(await waiting(first, second)).toHaveLength(2);
  });

  it('does not go back further than a week', async () => {
    const issueId = await missedByTheAi();
    await db
      .update(issue)
      .set({ createdAt: sql`now() - make_interval(days => ${REANALYSIS_MAX_AGE_DAYS + 1})` })
      .where(eq(issue.id, issueId));
    expect(await waiting(issueId)).toHaveLength(0);

    // Sent long ago, made into an issue today: it waited in the unassigned pool.
    const adopted = await missedByTheAi();
    await db
      .update(issue)
      .set({ reportedAt: sql`now() - interval '30 days'` })
      .where(eq(issue.id, adopted));
    expect(await waiting(adopted)).toHaveLength(1);
  });
});
