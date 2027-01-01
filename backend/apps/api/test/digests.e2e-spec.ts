import type { INestApplication } from '@nestjs/common';
import {
  TenantDbProvider,
  createArea,
  createIssueFromReport,
  eq,
  inArray,
  mainSchema,
  municipalitySchema,
  newId,
  newRefCode,
  type MainDb,
} from '@nit/db';
import { Mailer, type MailMessage } from '@nit/mail';
import {
  DIGEST_RETRY_JOB_OPTIONS,
  QUEUES,
  digestPeriod,
  digestSchema,
  type Boundary,
  type CivicAI,
  type SummarizeDigestRequest,
} from '@nit/shared';
import type { Job, Queue } from 'bullmq';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
// The worker's own processor, run in-process: this test plays the worker's part.
import { FakeCivicAI } from '../../worker/src/ai/fake-civic-ai.js';
import { MunicipalitiesRepository } from '../../worker/src/municipalities/municipalities.repository.js';
import { DigestProcessor } from '../../worker/src/processors/digest.processor.js';
import { MAIN_DB } from '../src/infra/database/database.module.js';
import { SEEDED, signIn, startApp } from './support/app.js';
import { dropMunicipality, onboardMunicipality, squareAround } from './support/municipality.js';

const { digest, issue, outbox } = municipalitySchema;
const { account, issueIndex } = mainSchema;
const MUNICIPALITY = 'mun_demo';
// A week nobody else writes: the one a run on this far-away Monday covers.
const NOW = new Date('2031-03-10T06:00:00Z');
const WEEK = digestPeriod(NOW).from;
// The Mondays after it, one per test, so that no test reads what another stored.
const monday = (weeksLater: number) => new Date(NOW.getTime() + weeksLater * 7 * 24 * 3600_000);
const weekOf = (due: Date) => digestPeriod(due).from;

class RecordingMailer extends Mailer {
  sent: MailMessage[] = [];
  /** Addresses the mail server refuses for now. */
  refused = new Set<string>();
  async send(message: MailMessage): Promise<void> {
    if (this.refused.has(message.to)) throw new Error('Email not sent: EENVELOPE 550');
    this.sent.push(message);
  }
}

/** A job as BullMQ hands it to the processor. `prevMillis` is when a scheduled job was due. */
const job = (data: object, opts: { prevMillis?: number } = {}, queuedAt = Date.now()) =>
  ({ id: 'test', data, opts, timestamp: queuedAt, attemptsMade: 0 }) as unknown as Job;

describe('The weekly digest (e2e)', () => {
  let app: INestApplication;
  let http: ReturnType<INestApplication['getHttpServer']>;
  let tenants: TenantDbProvider;
  const mailer = new RecordingMailer();
  const queue = { add: vi.fn(async () => ({})) };
  const SECOND_MANAGER = `digest-${newId('account').slice(-8)}@demo.test`;
  const made: { issues: string[]; refCode: string } = { issues: [], refCode: '' };
  const bearer = async (email: string) => ({
    Authorization: `Bearer ${(await signIn(app, email)).accessToken}`,
  });
  const worker = (ai: Partial<CivicAI>) => {
    const mainDb = app.get<MainDb>(MAIN_DB);
    const active = new MunicipalitiesRepository(mainDb, tenants);
    return new DigestProcessor(
      mainDb,
      tenants,
      active,
      ai as CivicAI,
      mailer,
      queue as unknown as Queue,
    );
  };
  const failing = { summarizeDigest: () => Promise.reject(new Error('AI is down')) };
  /** An AI that writes all three parts, and names an issue that was not in the figures. */
  const writing = (asked: SummarizeDigestRequest[] = []) => ({
    summarizeDigest: async (figures: SummarizeDigestRequest) => {
      asked.push(figures);
      return {
        headline: { en: 'One road needs a decision' },
        summary: { en: 'A week written by the AI.' },
        highlights: [
          {
            text: { en: 'The oldest pothole is still open.' },
            refCodes: [made.refCode, '2222-2222'],
          },
        ],
      };
    },
  });
  const [OLDER_WEEK, UNREADABLE_WEEK] = [weekOf(monday(6)), weekOf(monday(7))];
  const testWeeks = [WEEK, ...[1, 2, 3, 4, 5, 6, 7].map((later) => weekOf(monday(later)))];
  const removeWeek = async () => {
    const mainDb = app.get<MainDb>(MAIN_DB);
    // Every active municipality: one test runs the digest of all of them.
    await new MunicipalitiesRepository(mainDb, tenants).forEachActive((db) =>
      db.delete(digest).where(inArray(digest.weekStart, testWeeks)),
    );
  };
  const rowOf = async (week: string) => {
    const db = await tenants.forMunicipality(MUNICIPALITY);
    const [row] = await db.select().from(digest).where(eq(digest.weekStart, week));
    return row;
  };
  const returned = async (week: string) => {
    const list = await request(http)
      .get('/v1/staff/digests?limit=52')
      .set(await bearer(SEEDED.manager))
      .expect(200);
    return (list.body.items as Record<string, any>[]).find((row) => row.weekStart === week);
  };

  beforeAll(async () => {
    app = await startApp();
    http = app.getHttpServer();
    tenants = app.get(TenantDbProvider);
    await removeWeek();
    // An issue open for years: the first of the overdue ones the AI is told about.
    const db = await tenants.forMunicipality(MUNICIPALITY);
    made.refCode = newRefCode();
    const { issueId } = await db.transaction((tx) =>
      createIssueFromReport(tx, {
        reportId: newId('report'),
        refCode: made.refCode,
        status: 'reported',
        category: 'pothole',
        severity: 'critical',
        title: { en: 'Digest pothole' },
        description: null,
        location: { lat: 33.98, lng: 35.63 },
        fieldRoleId: null,
        needsReview: false,
        reportedAt: new Date('2019-01-07T10:00:00Z'),
        photos: [],
      }),
    );
    made.issues.push(issueId);
    await app
      .get<MainDb>(MAIN_DB)
      .insert(account)
      .values({
        id: newId('account'),
        email: SECOND_MANAGER,
        passwordHash: 'never signs in',
        displayName: 'Second manager',
        role: 'municipality_manager',
        municipalityId: MUNICIPALITY,
      });
  });

  afterAll(async () => {
    await removeWeek();
    const mainDb = app.get<MainDb>(MAIN_DB);
    const db = await tenants.forMunicipality(MUNICIPALITY);
    await mainDb.delete(account).where(eq(account.email, SECOND_MANAGER));
    await db.delete(outbox).where(inArray(outbox.aggregateId, made.issues));
    await db.delete(issue).where(inArray(issue.id, made.issues));
    await mainDb.delete(issueIndex).where(inArray(issueIndex.issueId, made.issues));
    await app.close();
  });

  it('stores the week with its own summary when the AI fails, and emails the managers once', async () => {
    const first = await worker(failing).digestOf(MUNICIPALITY, NOW);
    expect(first).toMatchObject({ weekStart: WEEK, byAi: false, notSent: 0 });
    expect(first.emailed).toBeGreaterThan(0);
    expect(mailer.sent.map((mail) => mail.to)).toContain(SEEDED.manager);
    expect(mailer.sent.map((mail) => mail.to)).not.toContain(SEEDED.viewer);
    expect(mailer.sent[0]?.text).toContain('The week from 2031-03-03 to 2031-03-09');

    const list = await request(http)
      .get('/v1/staff/digests?limit=1')
      .set(await bearer(SEEDED.manager))
      .expect(200);
    const [latest] = list.body.items as [Record<string, any>];
    expect(list.body.items).toHaveLength(1);
    expect(digestSchema.safeParse(latest).success).toBe(true);
    expect(latest.weekStart).toBe(WEEK);
    expect(latest.figures.period).toEqual({ from: WEEK, to: '2031-03-09' });
    // Nothing was reported in 2031; what is open today is still open then.
    expect(latest.figures.totals).toMatchObject({ reported: 0, resolved: 0 });
    expect(latest.figures.totals.overdue).toBe(latest.figures.totals.open);
    expect(latest.summary.en).toContain('New issues reported: 0');
    expect(Object.keys(latest.summary).sort()).toEqual(['ar', 'en', 'fr']);
    expect(JSON.stringify(list.body)).not.toContain('emailed');

    // The same week again, now with the AI's words (the stand-in writes none): the row is
    // written again, and nobody gets a second email.
    const sent = mailer.sent.length;
    const written = { headline: { en: 'Quiet' }, summary: { en: 'A quiet week.' }, highlights: [] };
    const asked: unknown[] = [];
    const ai = { summarizeDigest: async (figures: unknown) => (asked.push(figures), written) };
    const standIn = await worker(new FakeCivicAI()).digestOf(MUNICIPALITY, NOW);
    expect(standIn).toMatchObject({ byAi: false, emailed: 0 });
    expect(await worker(ai).digestOf(MUNICIPALITY, NOW)).toMatchObject({ byAi: true, emailed: 0 });
    expect(mailer.sent).toHaveLength(sent);
    expect(asked[0]).toMatchObject({ municipalityId: MUNICIPALITY, period: latest.figures.period });
    expect(asked[0]).not.toHaveProperty('urgentOpen');

    const again = await request(http)
      .get('/v1/staff/digests?limit=52')
      .set(await bearer(SEEDED.viewer))
      .expect(200);
    const stored = (again.body.items as Record<string, any>[]).find(
      (row) => row.weekStart === WEEK,
    );
    expect(stored?.summary).toEqual({ ...latest.summary, en: 'A quiet week.' });
    const weeks = (again.body.items as { weekStart: string }[]).map((row) => row.weekStart);
    expect(weeks).toEqual([...weeks].sort().reverse());
  });

  it('keeps the headline and the highlights the AI wrote, and returns and emails them', async () => {
    const due = monday(1);
    const asked: SummarizeDigestRequest[] = [];
    mailer.sent = [];
    expect(await worker(writing(asked)).digestOf(MUNICIPALITY, due)).toMatchObject({ byAi: true });
    expect(asked[0]?.overdueIssues[0]?.refCode).toBe(made.refCode);

    const digestOfWeek = await returned(weekOf(due));
    expect(digestSchema.safeParse(digestOfWeek).success).toBe(true);
    expect(digestOfWeek).toMatchObject({
      headline: { en: 'One road needs a decision' },
      summary: { en: 'A week written by the AI.' },
      // Only a code that was in the figures: the AI may not point at any other issue.
      highlights: [{ text: { en: 'The oldest pothole is still open.' }, refCodes: [made.refCode] }],
    });
    expect(mailer.sent[0]?.text).toContain('One road needs a decision');
    expect(mailer.sent[0]?.text).toContain(`The oldest pothole is still open. (${made.refCode})`);

    // The week again while the AI is away: what it wrote before stays, whole.
    expect(await worker(failing).digestOf(MUNICIPALITY, due)).toMatchObject({ byAi: true });
    expect(await worker(new FakeCivicAI()).digestOf(MUNICIPALITY, due)).toMatchObject({
      byAi: true,
    });
    expect(await returned(weekOf(due))).toEqual(digestOfWeek);
  });

  it('has no headline and no highlights when the backend wrote the summary itself', async () => {
    const due = monday(2);
    await worker(failing).digestOf(MUNICIPALITY, due);
    expect(await returned(weekOf(due))).toMatchObject({ headline: null, highlights: [] });
  });

  it('is marked as emailed only when everyone got it, and a later run emails only the others', async () => {
    const due = monday(3);
    const asked: SummarizeDigestRequest[] = [];
    mailer.sent = [];
    mailer.refused.add(SECOND_MANAGER);
    const first = await worker(writing(asked)).digestOf(MUNICIPALITY, due);
    expect(first).toMatchObject({ byAi: true, notSent: 1 });
    expect(first.emailed).toBeGreaterThan(0);
    expect((await rowOf(weekOf(due)))?.emailedAt).toBeNull();
    const reached = mailer.sent.map((mail) => mail.to);
    expect(reached).toContain(SEEDED.manager);

    // The mail server is back. The AI is not asked again: everyone reads the same text.
    mailer.refused.clear();
    mailer.sent = [];
    const second = await worker(writing(asked)).digestOf(MUNICIPALITY, due);
    expect(second).toMatchObject({ byAi: true, emailed: 1, notSent: 0 });
    expect(mailer.sent.map((mail) => mail.to)).toEqual([SECOND_MANAGER]);
    expect(mailer.sent[0]?.text).toContain('A week written by the AI.');
    expect(asked).toHaveLength(1);
    expect((await rowOf(weekOf(due)))?.emailedAt).toBeInstanceOf(Date);

    mailer.sent = [];
    expect(await worker(failing).digestOf(MUNICIPALITY, due)).toMatchObject({ emailed: 0 });
    expect(mailer.sent).toEqual([]);
  });

  it('fails the job of one municipality when an email was not sent, so that it is tried again', async () => {
    const due = monday(4);
    mailer.refused.add(SECOND_MANAGER);
    const one = job({ municipalityId: MUNICIPALITY, dueAt: due.toISOString() });
    await expect(worker(failing).process(one)).rejects.toThrow(/1 email/);
    mailer.refused.clear();
    await expect(worker(failing).process(one)).resolves.toMatchObject({
      weekStart: weekOf(due),
      emailed: 1,
    });
  });

  it('queues its own job, for the same week, for a municipality the weekly run could not finish', async () => {
    // Due on a Monday, run now: years away from it, as a worker that was down would.
    const due = monday(5);
    mailer.refused.add(SECOND_MANAGER);
    queue.add.mockClear();
    const result = await worker(failing).process(job({}, { prevMillis: due.getTime() }));
    mailer.refused.clear();

    expect((await rowOf(weekOf(due)))?.figures.period.from).toBe(weekOf(due));
    expect(result).toMatchObject({ queuedAgain: [MUNICIPALITY] });
    expect(queue.add).toHaveBeenCalledTimes(1);
    expect(queue.add).toHaveBeenCalledWith(
      QUEUES.digest,
      { municipalityId: MUNICIPALITY, dueAt: due.toISOString() },
      expect.objectContaining({ attempts: DIGEST_RETRY_JOB_OPTIONS.attempts }),
    );
  });

  it('takes the week from when a job was queued when nothing says when it was due', async () => {
    const queuedAt = monday(2).getTime() + 3 * 3600_000;
    const result = await worker(failing).process(
      job({ municipalityId: MUNICIPALITY }, {}, queuedAt),
    );
    expect(result).toMatchObject({ weekStart: weekOf(monday(2)) });
  });

  it('returns of a stored week only what the contract names, and not a week it cannot read', async () => {
    const stored = (await rowOf(WEEK))!;
    const db = await tenants.forMunicipality(MUNICIPALITY);
    // A week written by an older version: whole issue rows where the contract has three fields.
    const overdue = {
      refCode: made.refCode,
      category: 'pothole',
      severity: 'critical',
      title: { en: 'Digest pothole' },
      daysOpen: 9,
    };
    const older = {
      ...stored.figures,
      overdueIssues: [{ ...overdue, internalNote: 'call the contractor', fieldRoleId: 'frl_x' }],
      leftover: { rows: [1, 2, 3] },
    };
    const summary = { summaryEn: 'An older week', summaryI18n: {}, summaryMt: [] };
    await db.insert(digest).values([
      { weekStart: OLDER_WEEK, figures: older as never, ...summary },
      { weekStart: UNREADABLE_WEEK, figures: { totals: 'none' } as never, ...summary },
    ]);

    const read = await returned(OLDER_WEEK);
    expect(read?.figures.overdueIssues).toEqual([overdue]);
    expect(read?.figures).not.toHaveProperty('leftover');
    expect(JSON.stringify(read)).not.toContain('contractor');
    expect(await returned(UNREADABLE_WEEK)).toBeUndefined();
    // The weeks around them are returned as before.
    expect((await returned(WEEK))?.figures).toEqual(stored.figures);
  });

  it('is for managers and viewers, with a limit that makes sense', async () => {
    await request(http).get('/v1/staff/digests').expect(401);
    const refused = await request(http)
      .get('/v1/staff/digests')
      .set(await bearer(SEEDED.roads))
      .expect(403);
    expect(refused.body.error.code).toBe('FORBIDDEN');
    const bad = await request(http)
      .get('/v1/staff/digests?limit=0&week=1')
      .set(await bearer(SEEDED.manager))
      .expect(400);
    expect(bad.body.error.code).toBe('VALIDATION_FAILED');
  });

  it('tells the AI, and keeps, the areas most reports of the week came from', async () => {
    const town = await onboardMunicipality(app, (await signIn(app, SEEDED.admin)).accessToken);
    try {
      const db = await tenants.forMunicipality(town.id);
      const { lat, lng } = town.center;
      const around = (dLat: number) => squareAround(lat + dLat, lng) as Boundary;
      // Two areas next to each other, each about a kilometre across.
      await createArea(
        db,
        { id: newId('area'), name: { en: 'Harbour', ar: 'المرفأ' }, boundary: around(0) },
        town.managerId,
      );
      await createArea(
        db,
        { id: newId('area'), name: { fr: 'Colline' }, boundary: around(0.02) },
        town.managerId,
      );
      const reportAt = (dLat: number, status: 'reported' | 'rejected' = 'reported') =>
        db.transaction((tx) =>
          createIssueFromReport(tx, {
            reportId: newId('report'),
            refCode: newRefCode(),
            status,
            category: 'garbage',
            severity: 'low',
            title: { en: 'Hotspot test' },
            description: null,
            location: { lat: lat + dLat, lng },
            fieldRoleId: null,
            needsReview: false,
            reportedAt: new Date('2031-03-05T10:00:00Z'),
            photos: [],
          }),
        );
      for (const dLat of [0, 0.001, -0.001]) await reportAt(dLat);
      await reportAt(0.002, 'rejected');
      for (const dLat of [0.02, 0.021]) await reportAt(dLat);
      // In no area, and alone in its own.
      await reportAt(0.01);

      const asked: SummarizeDigestRequest[] = [];
      await worker(writing(asked)).digestOf(town.id, NOW);
      // The name in the platform's first language that the area has.
      const hotspots = [
        { area: 'المرفأ', reported: 3 },
        { area: 'Colline', reported: 2 },
      ];
      expect(asked[0]?.hotspots).toEqual(hotspots);
      const [row] = await db.select().from(digest).where(eq(digest.weekStart, WEEK));
      expect(row?.figures).toMatchObject({ hotspots });
    } finally {
      await dropMunicipality(app, town.id, town.slug);
    }
  });
});
