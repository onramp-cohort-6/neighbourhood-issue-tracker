import 'reflect-metadata';
import { inspect } from 'node:util';
import { Logger } from '@nestjs/common';
import { Test, type TestingModule } from '@nestjs/testing';
import {
  ISSUE_CHANGED_TOPIC,
  TenantDbProvider,
  and,
  asc,
  eq,
  geoPoint,
  inArray,
  loadIssueSnapshot,
  mainSchema,
  municipalitySchema,
  newId,
  newRefCode,
  sql,
  syncIssueIndex,
  type MainDb,
  type MunicipalityDb,
  findDuplicateCandidate,
} from '@nit/db';
import {
  DUPLICATE_AUTO_CONFIDENCE,
  EMBEDDING_DIMENSIONS,
  REPORT_MAX_ATTEMPTS,
  type CivicAI,
  type IssueCategory,
} from '@nit/shared';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { CIVIC_AI, FakeCivicAI } from '../src/ai/fake-civic-ai.js';
import { ENV, parseEnv, type Env } from '../src/config/env.js';
import { InfraModule, MAIN_DB } from '../src/infra/infra.module.js';
import { ReportPipeline } from '../src/reports/report-pipeline.js';

const { report, issueIndex, issueFollower } = mainSchema;
const { issue, issueEvent, issueMedia, issueReport, outbox } = municipalitySchema;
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
    separate?: boolean;
    followEmail?: string;
    category?: IssueCategory;
  }): Promise<string> {
    const id = newId('report');
    await mainDb.insert(report).values({
      id,
      refCode: newRefCode(),
      deviceKey: `test-${id}`,
      municipalityId: input.municipalityId === undefined ? MUNICIPALITY : input.municipalityId,
      location: geoPoint(input.point),
      description: input.description ?? null,
      category: input.category ?? null,
      locale: 'en',
      photos: [{ path: `test/${id}.jpg`, contentType: 'image/jpeg', bytes: 1 }],
      separate: input.separate ?? false,
      followEmail: input.followEmail ?? null,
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
    expect(row).toMatchObject({
      status: 'reported',
      category: 'pothole',
      needsReview: false,
      heldBack: false,
    });
    expect(row?.fieldRoleId).not.toBeNull();

    const [stored] = await mainDb.select().from(report).where(eq(report.id, reportId));
    expect(stored).toMatchObject({ status: 'routed', issueId, attempts: 1, lastError: null });
  });

  const issueOf = async (outcome: unknown) =>
    (
      await tenantDb
        .select()
        .from(issue)
        .where(eq(issue.id, (outcome as { issueId: string }).issueId))
    )[0];

  it("keeps the category the resident chose next to the AI's, which decides", async () => {
    const chosen = await run(
      await submit({
        point: await freePoint('pothole'),
        description: 'Huge pothole here',
        category: 'streetlight',
      }),
    );
    const none = await run(
      await submit({ point: await freePoint('pothole'), description: 'Huge pothole here' }),
    );

    expect(await issueOf(chosen)).toMatchObject({
      category: 'pothole',
      residentCategory: 'streetlight',
    });
    expect(await issueOf(none)).toMatchObject({ category: 'pothole', residentCategory: null });
  });

  it("files it under the resident's category when the AI could not be asked", async () => {
    const ai = moduleRef.get<CivicAI>(CIVIC_AI);
    const spy = vi
      .spyOn(ai, 'analyzeReport')
      .mockResolvedValue({ ok: false, reason: 'status 422 PHOTO_UNUSABLE' });
    const chosen = await run(
      await submit({ point: await freePoint('garbage'), category: 'garbage' }),
    );
    const none = await run(await submit({ point: await freePoint('other') }));
    spy.mockRestore();

    // Still for a person to check, and still not shown to residents.
    expect(await issueOf(chosen)).toMatchObject({
      category: 'garbage',
      residentCategory: 'garbage',
      needsReview: true,
      heldBack: true,
    });
    expect(await issueOf(none)).toMatchObject({ category: 'other', residentCategory: null });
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
    // Flagged, and not shown to residents until a person has looked.
    expect(flagged).toMatchObject({ needsReview: true, heldBack: true, status: 'reported' });
    const [, classified] = await tenantDb
      .select()
      .from(issueEvent)
      .where(eq(issueEvent.issueId, orderedId))
      .orderBy(asc(issueEvent.id));
    expect(classified?.data).toMatchObject({ reason: 'INSTRUCTIONS_IN_INPUT' });
  });

  it('flags an analysis the AI was not sure of, and not one at the threshold', async () => {
    const ai = moduleRef.get<CivicAI>(CIVIC_AI);
    const threshold = parseEnv().AI_REVIEW_BELOW_CONFIDENCE;
    const spy = vi.spyOn(ai, 'analyzeReport');
    const analysed = async (confidence: number) => {
      spy.mockResolvedValueOnce({
        ok: true,
        valid: true,
        category: 'graffiti',
        severity: 'low',
        title: { en: 'Paint on a wall' },
        description: null,
        confidence,
      });
      const outcome = await run(await submit({ point: await freePoint('graffiti') }));
      const issueId = (outcome as { issueId: string }).issueId;
      const [row] = await tenantDb.select().from(issue).where(eq(issue.id, issueId));
      return row;
    };

    const below = await analysed(threshold - 0.01);
    const at = await analysed(threshold);
    spy.mockRestore();

    expect(below).toMatchObject({ status: 'reported', category: 'graffiti', needsReview: true });
    expect(at).toMatchObject({ status: 'reported', category: 'graffiti', needsReview: false });
    // Not sure of the category is a reason to check it, not to hide a real issue.
    expect([below?.heldBack, at?.heldBack]).toEqual([false, false]);
  });

  it('keeps no index on the vectors: they are compared only with the few issues nearby', async () => {
    // The candidates of a report come from the place (the spatial index); the distance is
    // computed for those rows. No query asks for "the nearest vectors of the table", the
    // only question an HNSW index answers, and that index is paid for on every write.
    const indexes = await tenantDb.execute<{ indexdef: string }>(
      sql`select indexdef from pg_indexes where schemaname = current_schema() and tablename = 'issue'`,
    );
    const onVectors = indexes.rows.filter((row) => /hnsw|embedding/i.test(row.indexdef));
    expect(onVectors).toEqual([]);
  });

  it('stores the vector of the analysis and sends its similarity to nearby issues', async () => {
    const ai = moduleRef.get<CivicAI>(CIVIC_AI);
    const analyze = vi.spyOn(ai, 'analyzeReport');
    const match = vi.spyOn(ai, 'matchDuplicate');
    /** A vector of the stored length pointing along one axis. */
    const along = (axis: number) =>
      Array.from({ length: EMBEDDING_DIMENSIONS }, (_, index) => (index === axis ? 1 : 0));
    const point = await freePoint('sidewalk', [20, 40, 60, 80]);
    // Only the issues of this test: an open issue of another category may be near too.
    const mine = new Set<string>();
    let seen: (number | null)[] = [];
    const reportAt = async (
      meters: number,
      embedding: { model: string; vector: number[] } | undefined,
    ) => {
      analyze.mockResolvedValueOnce({
        ok: true,
        valid: true,
        category: 'sidewalk',
        severity: 'low',
        title: { en: 'Broken paving' },
        description: null,
        confidence: 0.9,
        ...(embedding ? { embedding } : {}),
      });
      // "Different" keeps every report an issue of its own, so each can be compared.
      match.mockImplementationOnce(async (_report, candidates) => {
        seen = candidates
          .filter((candidate) => mine.has(candidate.issueId))
          .map((candidate) => candidate.similarity);
        return { verdict: 'different', issueId: null, confidence: 0.9 };
      });
      const outcome = await run(await submit({ point: north(point, meters) }));
      const issueId = (outcome as { issueId: string }).issueId;
      mine.add(issueId);
      const [row] = await tenantDb
        .select({ embedding: issue.embedding, embeddingModel: issue.embeddingModel })
        .from(issue)
        .where(eq(issue.id, issueId));
      return row;
    };

    // The first issue keeps its vector and the model that made it.
    const first = await reportAt(0, { model: 'embed-a', vector: along(0) });
    expect(first?.embeddingModel).toBe('embed-a');
    expect(first?.embedding).toEqual(along(0));

    // The same direction, whatever the length: 1.
    const half = along(0).map((value) => value / 2);
    await reportAt(20, { model: 'embed-a', vector: half });
    expect(seen).toEqual([1]);

    // At a right angle to both: 0, for each of the two issues.
    await reportAt(40, { model: 'embed-a', vector: along(1) });
    expect(seen).toEqual([0, 0]);

    // Another model made it: its vectors cannot be compared with the stored ones.
    await reportAt(60, { model: 'embed-b', vector: along(0) });
    expect(seen).toEqual([null, null, null]);

    // No vector, or one of another length: no similarity, and none stored.
    const none = await reportAt(80, undefined);
    expect(seen).toEqual([null, null, null, null]);
    expect(none).toEqual({ embedding: null, embeddingModel: null });
    const short = await reportAt(80, { model: 'embed-a', vector: [1, 0, 0] });
    expect(seen).toEqual([null, null, null, null, null]);
    expect(short).toEqual({ embedding: null, embeddingModel: null });

    analyze.mockRestore();
    match.mockRestore();
  });

  it("follows the AI's opinion on whether a nearby report is the same issue", async () => {
    const ai = moduleRef.get<CivicAI>(CIVIC_AI);
    const spy = vi.spyOn(ai, 'matchDuplicate');
    const point = await freePoint('streetlight', [20, 40]);
    const first = await run(await submit({ point, description: 'Broken street light' }));
    const firstId = (first as { issueId: string }).issueId;
    const answerOnce = (verdict: 'same' | 'different' | 'unsure', confidence: number) =>
      spy.mockImplementationOnce(async (_report, candidates) => {
        // The first issue is among the open issues the AI is shown, with what it needs.
        const shown = candidates.find((candidate) => candidate.issueId === firstId);
        expect(shown).toMatchObject({ category: 'streetlight' });
        // Its own photo, and those of the reports merged into it since.
        expect(shown?.photoPaths.length).toBeGreaterThan(0);
        expect(shown?.distanceMeters).toBeGreaterThan(20);
        return { verdict, issueId: verdict === 'different' ? null : firstId, confidence };
      });

    // Sure it is the same: a +1, even though the fixed rule would not match (other category).
    answerOnce('same', 0.95);
    const same = await run(await submit({ point: north(point, 40), description: 'Garbage' }));
    expect(same).toMatchObject({ result: 'upvoted', issueId: firstId });
    const upvotes = await tenantDb
      .select()
      .from(issueEvent)
      .where(eq(issueEvent.issueId, firstId))
      .orderBy(asc(issueEvent.id));
    expect(upvotes.at(-1)).toMatchObject({ type: 'upvoted' });
    expect(upvotes.at(-1)?.data).toMatchObject({ matchedBy: 'ai', confidence: 0.95 });

    // Sure it is another one: its own issue, where the fixed rule would have merged them.
    answerOnce('different', 0.9);
    const different = await run(
      await submit({ point: north(point, 50), description: 'Another street light' }),
    );
    expect(different).toMatchObject({ result: 'created' });

    // Not sure, or "same" without enough confidence: its own issue, with a note for staff.
    for (const [verdict, confidence] of [
      ['unsure', 0.5],
      ['same', DUPLICATE_AUTO_CONFIDENCE - 0.1],
    ] as const) {
      answerOnce(verdict, confidence);
      const unsure = await run(
        await submit({ point: north(point, 30), description: 'Sewage smell' }),
      );
      expect(unsure).toMatchObject({ result: 'created' });
      const notes = await tenantDb
        .select()
        .from(issueEvent)
        .where(eq(issueEvent.issueId, (unsure as { issueId: string }).issueId))
        .orderBy(asc(issueEvent.id));
      expect(notes.at(-1)?.data).toMatchObject({
        reason: 'POSSIBLE_DUPLICATE',
        possibleDuplicateOf: firstId,
      });
    }
    spy.mockRestore();

    const [row] = await tenantDb.select().from(issue).where(eq(issue.id, firstId));
    expect(row?.upvoteCount).toBe(1);
  });

  it('matches by distance and category when the AI could not compare the photos', async () => {
    const point = await freePoint('streetlight', [20]);
    const first = await run(await submit({ point, description: 'Broken street light' }));
    const firstId = (first as { issueId: string }).issueId;
    const spy = vi
      .spyOn(moduleRef.get<CivicAI>(CIVIC_AI), 'matchDuplicate')
      .mockResolvedValueOnce({ verdict: 'unsure', issueId: firstId, confidence: 0 });
    const second = await run(
      await submit({ point: north(point, 20), description: 'Street light is out' }),
    );
    spy.mockRestore();
    expect(second).toMatchObject({ result: 'upvoted', issueId: firstId });
  });

  it('does not merge into an issue the AI ruled out because it could not compare another', async () => {
    const point = await freePoint('streetlight', [10, 20]);
    const first = await run(await submit({ point, description: 'Broken street light' }));
    const other = await run(await submit({ point: north(point, 10), description: 'Sewage smell' }));
    const firstId = (first as { issueId: string }).issueId;
    const otherId = (other as { issueId: string }).issueId;
    const spy = vi
      .spyOn(moduleRef.get<CivicAI>(CIVIC_AI), 'matchDuplicate')
      .mockResolvedValueOnce({ verdict: 'unsure', issueId: otherId, confidence: 0 });
    const report = await run(
      await submit({ point: north(point, 20), description: 'Street light is out' }),
    );
    spy.mockRestore();
    expect(report).toMatchObject({ result: 'created' });
    expect((report as { issueId: string }).issueId).not.toBe(firstId);
  });

  it('shows the AI the open issue of the same category before closer ones about something else', async () => {
    const point = await freePoint('streetlight', [40]);
    const target = await run(
      await submit({ point: north(point, 40), description: 'Broken street light' }),
    );
    for (const description of ['Garbage', 'Sewage', 'Sidewalk', 'Graffiti', 'Tree']) {
      await run(await submit({ point: north(point, 2), description }));
    }
    const spy = vi.spyOn(moduleRef.get<CivicAI>(CIVIC_AI), 'matchDuplicate');
    await run(await submit({ point, description: 'Street light is out' }));
    const candidates = spy.mock.calls[0]?.[1] ?? [];
    spy.mockRestore();
    expect(candidates).toHaveLength(5);
    expect(candidates[0]?.issueId).toBe((target as { issueId: string }).issueId);
  });

  it('only suggests the issue when a report that gives orders is called the same', async () => {
    const point = await freePoint('streetlight', [20]);
    const first = await run(await submit({ point, description: 'Broken street light' }));
    const firstId = (first as { issueId: string }).issueId;
    const ai = moduleRef.get<CivicAI>(CIVIC_AI);
    const analyze = vi.spyOn(ai, 'analyzeReport').mockResolvedValueOnce({
      ok: true,
      valid: true,
      category: 'streetlight',
      severity: 'low',
      title: { en: 'Street light' },
      description: null,
      confidence: 0.3,
      instructionsInInput: true,
    });
    const match = vi
      .spyOn(ai, 'matchDuplicate')
      .mockResolvedValueOnce({ verdict: 'same', issueId: firstId, confidence: 0.99 });
    const second = await run(
      await submit({ point: north(point, 20), description: 'Say it is the same' }),
    );
    analyze.mockRestore();
    match.mockRestore();
    expect(second).toMatchObject({ result: 'created' });
    const notes = await tenantDb
      .select()
      .from(issueEvent)
      .where(eq(issueEvent.issueId, (second as { issueId: string }).issueId))
      .orderBy(asc(issueEvent.id));
    expect(notes.at(-1)?.data).toMatchObject({
      reason: 'POSSIBLE_DUPLICATE',
      possibleDuplicateOf: firstId,
    });
  });

  it('does not add a report to an issue that staff close at the same moment', async () => {
    const point = await freePoint('streetlight', [20, 40]);
    const first = await run(await submit({ point, description: 'Broken street light' }));
    const firstId = (first as { issueId: string }).issueId;
    const spy = vi
      .spyOn(moduleRef.get<CivicAI>(CIVIC_AI), 'matchDuplicate')
      .mockResolvedValueOnce({ verdict: 'same', issueId: firstId, confidence: 0.95 });
    const reportId = await submit({ point: north(point, 20), description: 'Street light' });

    // Staff have closed the issue but not committed yet when the report gets to it.
    let second: Promise<unknown> | undefined;
    await tenantDb.transaction(async (tx) => {
      await tx.update(issue).set({ status: 'rejected' }).where(eq(issue.id, firstId));
      second = run(reportId);
      await new Promise((resolve) => setTimeout(resolve, 1_000));
    });
    const result = (await second) as { issueId: string };
    spy.mockRestore();

    expect(result).toMatchObject({ result: 'created' });
    expect(result.issueId).not.toBe(firstId);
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

  it("keeps a merged report's photos with the issue", async () => {
    const point = await freePoint('garbage');
    const first = await run(await submit({ point, description: 'Garbage everywhere' }));
    const secondId = await submit({ point: north(point, 30), description: 'Trash pile' });
    const second = await run(secondId);
    const issueId = (first as { issueId: string }).issueId;

    expect(second).toMatchObject({ result: 'upvoted', issueId });
    const media = await tenantDb
      .select({ path: issueMedia.path, kind: issueMedia.kind })
      .from(issueMedia)
      .where(eq(issueMedia.issueId, issueId));
    expect(media).toHaveLength(2);
    expect(media).toContainEqual({ path: `test/${secondId}.jpg`, kind: 'report' });
  });

  it('never merges a report the resident says is a different issue, and tells staff', async () => {
    const point = await freePoint('garbage');
    const first = await run(await submit({ point, description: 'Garbage everywhere' }));
    const firstId = (first as { issueId: string }).issueId;
    const apart = await run(
      await submit({ point: north(point, 30), description: 'Trash pile', separate: true }),
    );

    expect(apart).toMatchObject({ result: 'created' });
    const apartId = (apart as { issueId: string }).issueId;
    expect(apartId).not.toBe(firstId);
    const [row] = await tenantDb
      .select({ needsReview: issue.needsReview })
      .from(issue)
      .where(eq(issue.id, apartId));
    expect(row).toEqual({ needsReview: true });
    const notes = await tenantDb
      .select({ data: issueEvent.data })
      .from(issueEvent)
      .where(and(eq(issueEvent.issueId, apartId), eq(issueEvent.type, 'note')));
    expect(notes.map((note) => note.data)).toContainEqual(
      expect.objectContaining({
        reason: 'POSSIBLE_DUPLICATE',
        possibleDuplicateOf: firstId,
        residentSaysDifferent: true,
      }),
    );
    const [original] = await tenantDb
      .select({ upvoteCount: issue.upvoteCount })
      .from(issue)
      .where(eq(issue.id, firstId));
    expect(original).toEqual({ upvoteCount: 0 });
  });

  it('does not hide a good report inside one that is held back', async () => {
    const point = await freePoint('pothole');
    const held = await run(await submit({ point, description: 'Huge pothole here' }));
    const heldId = (held as { issueId: string }).issueId;
    await tenantDb.update(issue).set({ heldBack: true }).where(eq(issue.id, heldId));

    const good = await run(await submit({ point: north(point, 20), description: 'Pothole' }));

    expect(good).toMatchObject({ result: 'created' });
    const goodId = (good as { issueId: string }).issueId;
    const [row] = await tenantDb.select().from(issue).where(eq(issue.id, goodId));
    expect(row).toMatchObject({ category: 'pothole', heldBack: false });
    // The next report joins the one residents can see.
    expect(
      await run(await submit({ point: north(point, 10), description: 'Pothole again' })),
    ).toMatchObject({ result: 'upvoted', issueId: goodId });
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

  it('makes the resident a follower of the issue the report becomes, then forgets the address', async () => {
    const point = await freePoint('pothole');
    const stamp = Date.now().toString(36);
    const [first, second, spam] = [
      `first-${stamp}@pipeline.test`,
      `second-${stamp}@pipeline.test`,
      `spam-${stamp}@pipeline.test`,
    ];
    const followers = (issueId: string) =>
      mainDb
        .select({ email: issueFollower.email, locale: issueFollower.locale })
        .from(issueFollower)
        .where(eq(issueFollower.issueId, issueId))
        .orderBy(issueFollower.email);

    const firstReport = await submit({ point, description: 'Deep pothole', followEmail: first });
    const created = (await run(firstReport)) as { issueId: string };
    // A second report of the same problem is merged: its sender follows the same issue.
    const merged = await run(
      await submit({ point: north(point, 20), description: 'Pothole', followEmail: second }),
    );
    expect(merged).toMatchObject({ result: 'upvoted', issueId: created.issueId });
    expect(await followers(created.issueId)).toEqual([
      { email: first, locale: 'en' },
      { email: second, locale: 'en' },
    ]);
    const [stored] = await mainDb
      .select({ followEmail: report.followEmail })
      .from(report)
      .where(eq(report.id, firstReport));
    expect(stored).toEqual({ followEmail: null });

    // A report that is not a civic issue has nothing to follow.
    const rejected = (await run(
      await submit({ point: randomPointInDemo(), description: 'spam spam', followEmail: spam }),
    )) as { issueId: string };
    expect(await followers(rejected.issueId)).toEqual([]);
    await mainDb.delete(issueFollower).where(eq(issueFollower.issueId, created.issueId));
  });

  it('adds the follow unconfirmed, and names who to ask, where follows are confirmed', async () => {
    const env = moduleRef.get<Env>(ENV);
    const email = `form-${Date.now().toString(36)}@pipeline.test`;
    env.FOLLOW_CONFIRM_URL = 'https://app.test/confirm-follow?token={token}';
    try {
      const reportId = await submit({
        point: await freePoint('pothole'),
        description: 'Deep pothole',
        followEmail: email,
      });
      const outcome = await run(reportId);
      const [follower] = await mainDb
        .select()
        .from(issueFollower)
        .where(eq(issueFollower.email, email));
      expect(follower).toMatchObject({ confirmedAt: null });
      expect(outcome).toMatchObject({ result: 'created', confirmFollower: follower!.id });
    } finally {
      env.FOLLOW_CONFIRM_URL = undefined;
      await mainDb.delete(issueFollower).where(eq(issueFollower.email, email));
    }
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

  it("keeps the resident's words out of the error when the issue cannot be saved", async () => {
    const words = `WORDS-OF-THE-RESIDENT-${newId('report')}`;
    const reportId = await submit({ point: randomPointInDemo(), description: words });
    // A category the database refuses: the insert of the issue fails.
    const spy = vi.spyOn(moduleRef.get<CivicAI>(CIVIC_AI), 'analyzeReport').mockResolvedValueOnce({
      ok: true,
      valid: true,
      category: 'volcano' as IssueCategory,
      severity: 'low',
      title: { en: 'A title' },
      description: { en: words },
      confidence: 0.99,
    });

    const error = await pipeline.process(reportId).then(
      () => null,
      (thrown: unknown) => thrown as Error,
    );
    spy.mockRestore();

    // What a queue or a logger may keep of it: message, stack and the chain of causes.
    expect(error?.message).toContain('issue_category_valid');
    expect([error?.message, error?.stack, inspect(error, { depth: 5 })].join('\n')).not.toContain(
      words,
    );
    const [stored] = await mainDb.select().from(report).where(eq(report.id, reportId));
    expect(stored?.status).toBe('received');
    expect(stored?.lastError).toContain('issue_category_valid');
    expect(stored?.lastError).not.toContain(words);
  });

  describe('why the system decided', () => {
    const { fieldRole } = municipalitySchema;
    const meta = { model: 'test-model', promptVersion: 'match-field-role.v1', latencyMs: 7 };
    const eventsOf = (issueId: string) =>
      tenantDb
        .select()
        .from(issueEvent)
        .where(eq(issueEvent.issueId, issueId))
        .orderBy(asc(issueEvent.id));

    it('writes which team the AI chose and what made the choice', async () => {
      const ai = moduleRef.get<CivicAI>(CIVIC_AI);
      const [lighting] = await tenantDb
        .select({ id: fieldRole.id })
        .from(fieldRole)
        .where(eq(fieldRole.nameEn, 'Street lighting'));
      // Not the team that lists potholes: only the AI's answer can explain it.
      const spy = vi
        .spyOn(ai, 'matchFieldRole')
        .mockResolvedValueOnce({ fieldRoleId: lighting!.id, meta });

      const outcome = await run(
        await submit({ point: await freePoint('pothole'), description: 'Huge pothole here' }),
      );
      spy.mockRestore();

      const issueId = (outcome as { issueId: string }).issueId;
      const [row] = await tenantDb.select().from(issue).where(eq(issue.id, issueId));
      expect(row?.fieldRoleId).toBe(lighting!.id);
      const events = await eventsOf(issueId);
      expect(events.map((event) => event.type)).toEqual(['created', 'classified', 'assigned']);
      expect(events[2]).toMatchObject({ actorType: 'system', actorId: null });
      expect(events[2]?.data).toEqual({ fieldRoleId: lighting!.id, matchedBy: 'ai', ai: meta });
    });

    it("says a rule chose the team when no model did: the municipality's own list", async () => {
      // The stand-in takes the first team that lists the category.
      const outcome = await run(
        await submit({ point: await freePoint('pothole'), description: 'Huge pothole here' }),
      );

      const issueId = (outcome as { issueId: string }).issueId;
      const [row] = await tenantDb.select().from(issue).where(eq(issue.id, issueId));
      const routing = (await eventsOf(issueId)).find((event) => event.type === 'assigned');
      expect(routing?.data).toMatchObject({ fieldRoleId: row?.fieldRoleId, matchedBy: 'rule' });
    });

    it('writes no routing entry when no team was chosen', async () => {
      const ai = moduleRef.get<CivicAI>(CIVIC_AI);
      const spy = vi.spyOn(ai, 'matchFieldRole').mockResolvedValueOnce({ fieldRoleId: null, meta });

      const outcome = await run(
        await submit({ point: await freePoint('pothole'), description: 'Huge pothole here' }),
      );
      spy.mockRestore();

      const events = await eventsOf((outcome as { issueId: string }).issueId);
      expect(events.map((event) => event.type)).toEqual(['created', 'classified']);
    });

    it('says what decided each merge: the AI with its verdict, or the fixed rule', async () => {
      const ai = moduleRef.get<CivicAI>(CIVIC_AI);
      const compared = { model: 'test-model', promptVersion: 'match-duplicate.v1', latencyMs: 9 };
      const point = await freePoint('garbage', [30, 60]);
      const first = await run(await submit({ point, description: 'Garbage everywhere' }));
      const firstId = (first as { issueId: string }).issueId;

      const spy = vi.spyOn(ai, 'matchDuplicate').mockResolvedValueOnce({
        verdict: 'same',
        issueId: firstId,
        confidence: 0.96,
        meta: compared,
      });
      await run(await submit({ point: north(point, 30), description: 'Trash pile' }));
      spy.mockRestore();
      // The stand-in has no opinion: distance and category decide.
      await run(await submit({ point: north(point, 60), description: 'Garbage again' }));

      const upvotes = (await eventsOf(firstId)).filter((event) => event.type === 'upvoted');
      expect(upvotes).toHaveLength(2);
      expect(upvotes[0]?.data).toMatchObject({
        matchedBy: 'ai',
        verdict: 'same',
        confidence: 0.96,
        ai: compared,
      });
      expect(upvotes[1]?.data).toMatchObject({ matchedBy: 'rule' });
      expect(upvotes[1]?.data).not.toHaveProperty('ai');
    });

    it('keeps the verdict and what made it on a suggested duplicate', async () => {
      const ai = moduleRef.get<CivicAI>(CIVIC_AI);
      const compared = { model: 'test-model', promptVersion: 'match-duplicate.v1', latencyMs: 9 };
      const point = await freePoint('sewage', [30]);
      const first = await run(await submit({ point, description: 'Sewage smell' }));
      const firstId = (first as { issueId: string }).issueId;
      const spy = vi.spyOn(ai, 'matchDuplicate').mockResolvedValueOnce({
        verdict: 'unsure',
        issueId: firstId,
        confidence: 0.5,
        meta: compared,
      });

      const second = await run(await submit({ point: north(point, 30), description: 'Sewage' }));
      spy.mockRestore();

      const events = await eventsOf((second as { issueId: string }).issueId);
      expect(events.at(-1)?.data).toEqual({
        reason: 'POSSIBLE_DUPLICATE',
        possibleDuplicateOf: firstId,
        matchedBy: 'ai',
        verdict: 'unsure',
        confidence: 0.5,
        ai: compared,
      });
    });
  });

  describe('a report the AI calls not a civic issue', () => {
    const meta = { model: 'test-model', promptVersion: 'v9', latencyMs: 12 };

    async function analysed(answer: { confidence: number; instructionsInInput?: boolean }) {
      const spy = vi
        .spyOn(moduleRef.get<CivicAI>(CIVIC_AI), 'analyzeReport')
        .mockResolvedValueOnce({
          ok: true,
          valid: false,
          category: 'other',
          severity: 'low',
          title: { en: 'A photo of a person' },
          description: null,
          meta,
          ...answer,
        });
      const outcome = await run(await submit({ point: randomPointInDemo() }));
      spy.mockRestore();
      const issueId = (outcome as { issueId: string }).issueId;
      const [row] = await tenantDb.select().from(issue).where(eq(issue.id, issueId));
      const events = await tenantDb
        .select()
        .from(issueEvent)
        .where(eq(issueEvent.issueId, issueId))
        .orderBy(asc(issueEvent.id));
      return { outcome, issue: row, events };
    }

    it('is rejected when the AI was sure, and the entry keeps what the analysis said', async () => {
      const { outcome, issue: row, events } = await analysed({ confidence: 0.97 });

      expect(outcome).toMatchObject({ result: 'rejected' });
      expect(row).toMatchObject({ status: 'rejected', needsReview: false });
      expect(events[1]).toMatchObject({ type: 'status_changed', toStatus: 'rejected' });
      expect(events[1]?.data).toEqual({
        reason: 'NOT_CIVIC',
        confidence: 0.97,
        category: 'other',
        ai: meta,
      });
    });

    it('goes to a person, not to the rejected ones, when the AI was not sure', async () => {
      const confidence = parseEnv().AI_REVIEW_BELOW_CONFIDENCE - 0.01;
      const { outcome, issue: row, events } = await analysed({ confidence });

      expect(outcome).toMatchObject({ result: 'created' });
      expect(row).toMatchObject({
        status: 'reported',
        needsReview: true,
        heldBack: true,
        fieldRoleId: null,
      });
      expect(events.some((event) => event.toStatus === 'rejected')).toBe(false);
      expect(events[1]).toMatchObject({ type: 'classified' });
      expect(events[1]?.data).toMatchObject({
        reason: 'NOT_CIVIC',
        valid: false,
        confidence,
        ai: meta,
      });
    });

    it('goes to a person when the report gives the AI orders, however sure the answer', async () => {
      const {
        outcome,
        issue: row,
        events,
      } = await analysed({
        confidence: 0.99,
        instructionsInInput: true,
      });

      expect(outcome).toMatchObject({ result: 'created' });
      expect(row).toMatchObject({ status: 'reported', needsReview: true, heldBack: true });
      expect(events[1]).toMatchObject({ type: 'classified' });
      expect(events[1]?.data).toMatchObject({ reason: 'INSTRUCTIONS_IN_INPUT', valid: false });
    });
  });

  describe('a report whose municipality database cannot be reached', () => {
    const isSwept = async (reportId: string) =>
      (await pipeline.findStuck()).some((row) => row.id === reportId);

    /** Moves the report into the past: it was sent this long ago. */
    const sentAgo = (reportId: string, minutes: number) =>
      mainDb
        .update(report)
        .set({ createdAt: sql`now() - make_interval(mins => ${minutes})` })
        .where(eq(report.id, reportId));

    /** One job as BullMQ runs it: three attempts, each failing. */
    async function failingJob(reportId: string) {
      for (const attempt of [1, 2, 3]) {
        await expect(pipeline.process(reportId, { attempt, of: 3 })).rejects.toThrow(
          'ECONNREFUSED',
        );
      }
    }

    const outage = () =>
      vi
        .spyOn(moduleRef.get(TenantDbProvider), 'forMunicipality')
        .mockRejectedValue(new Error('connect ECONNREFUSED 127.0.0.1:5432'));

    it('is run again at growing intervals, so ten minutes of outage do not end it', async () => {
      const reportId = await submit({
        point: await freePoint('pothole'),
        description: 'Huge pothole here',
      });
      const down = outage();
      try {
        await failingJob(reportId); // the job of the intake
        await sentAgo(reportId, 1);
        expect(await isSwept(reportId)).toBe(false);

        await sentAgo(reportId, 3);
        expect(await isSwept(reportId)).toBe(true);
        await failingJob(reportId); // the sweep's first
        expect(await isSwept(reportId)).toBe(false);

        await sentAgo(reportId, 5);
        expect(await isSwept(reportId)).toBe(true);
        await failingJob(reportId); // its second
        await sentAgo(reportId, 7);
        expect(await isSwept(reportId)).toBe(false);
      } finally {
        down.mockRestore();
      }

      // The database is back, ten minutes after the report was sent.
      await sentAgo(reportId, 10);
      expect(await isSwept(reportId)).toBe(true);
      expect(await run(reportId)).toMatchObject({ result: 'created' });
      const [stored] = await mainDb.select().from(report).where(eq(report.id, reportId));
      // One per job, not one per attempt of a job.
      expect(stored).toMatchObject({ status: 'routed', attempts: 4, lastError: null });
    });

    it('is given up on after the last round: said once as an error, and swept no more', async () => {
      const reportId = await submit({ point: await freePoint('pothole') });
      await mainDb
        .update(report)
        .set({ attempts: REPORT_MAX_ATTEMPTS - 1, createdAt: sql`now() - interval '3 days'` })
        .where(eq(report.id, reportId));
      expect(await isSwept(reportId)).toBe(true);

      const down = outage();
      const error = vi.spyOn(Logger.prototype, 'error').mockImplementation(() => undefined);
      try {
        await failingJob(reportId);
        expect(error).toHaveBeenCalledTimes(1);
        expect(String(error.mock.calls[0]?.[0])).toContain(reportId);
      } finally {
        down.mockRestore();
        error.mockRestore();
      }

      expect(await isSwept(reportId)).toBe(false);
      const [stored] = await mainDb.select().from(report).where(eq(report.id, reportId));
      expect(stored).toMatchObject({ status: 'received', attempts: REPORT_MAX_ATTEMPTS });
    });
  });
});
