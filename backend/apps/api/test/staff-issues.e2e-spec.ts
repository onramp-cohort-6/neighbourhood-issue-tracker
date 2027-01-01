import type { INestApplication } from '@nestjs/common';
import {
  TenantDbProvider,
  createIssueFromReport,
  refreshIssuePriority,
  refreshOpenPriorities,
  and,
  eq,
  inArray,
  mainSchema,
  municipalitySchema,
  newId,
  newRefCode,
  type MainDb,
  type MunicipalityDb,
} from '@nit/db';
import { getQueueToken } from '@nestjs/bullmq';
import { AI_OPINION_JOB_OPTIONS, QUEUES } from '@nit/shared';
import type { Queue } from 'bullmq';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { MAIN_DB } from '../src/infra/database/database.module.js';
import { SEEDED, removePhotos, signIn, startApp } from './support/app.js';

const { issue, issueEvent, issueReport, fieldRole, outbox, staff } = municipalitySchema;
const { issueIndex } = mainSchema;
const JPEG = Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10, 0x4a, 0x46, 0x49, 0x46]);

describe('Staff issues (e2e)', () => {
  let app: INestApplication;
  let http: ReturnType<INestApplication['getHttpServer']>;
  let mainDb: MainDb;
  let db: MunicipalityDb;
  let roles: Map<string, string>;
  const tokens: Record<string, string> = {};
  const created: string[] = [];
  const photoUrls: string[] = [];

  beforeAll(async () => {
    app = await startApp();
    http = app.getHttpServer();
    mainDb = app.get(MAIN_DB);
    db = await app.get(TenantDbProvider).forMunicipality('mun_demo');
    const rows = await db.select({ id: fieldRole.id, name: fieldRole.nameEn }).from(fieldRole);
    roles = new Map(rows.map((row) => [row.name as string, row.id]));
    for (const who of ['manager', 'viewer', 'roads', 'lighting', 'admin'] as const) {
      tokens[who] = (await signIn(app, SEEDED[who])).accessToken;
    }
  });

  afterAll(async () => {
    await removePhotos(app, photoUrls);
    if (created.length > 0) {
      await db.delete(outbox).where(inArray(outbox.aggregateId, created));
      await db.delete(issue).where(inArray(issue.id, created));
      await mainDb.delete(issueIndex).where(inArray(issueIndex.issueId, created));
    }
    await app.close();
  });

  /** A fresh issue routed to the roads team, so tests never touch the demo data. */
  async function newIssue(roleName = 'Roads and sidewalks'): Promise<string> {
    const { issueId } = await db.transaction((tx) =>
      createIssueFromReport(tx, {
        reportId: newId('report'),
        refCode: newRefCode(),
        status: 'reported',
        category: 'pothole',
        severity: 'medium',
        title: { en: 'Test pothole' },
        description: null,
        location: { lat: 33.98, lng: 35.63 },
        fieldRoleId: roles.get(roleName) ?? null,
        needsReview: false,
        reportedAt: new Date(),
        photos: [],
      }),
    );
    created.push(issueId);
    return issueId;
  }

  const as = (who: string) => ({ Authorization: `Bearer ${tokens[who]}` });

  it('lets a field officer see the issues of their team only', async () => {
    const roads = await newIssue();
    const lighting = await newIssue('Street lighting');

    const list = await request(http)
      .get('/v1/staff/issues')
      .query({ limit: 100 })
      .set(as('roads'))
      .expect(200);
    const ids = list.body.items.map((item: { id: string }) => item.id);
    expect(ids).toContain(roads);
    expect(ids).not.toContain(lighting);

    // Not visible means not found, so the issue's existence does not leak.
    const hidden = await request(http)
      .get(`/v1/staff/issues/${lighting}`)
      .set(as('roads'))
      .expect(404);
    expect(hidden.body.error.code).toBe('NOT_FOUND');
  });

  it('lets a viewer read every issue and change nothing', async () => {
    const roads = await newIssue();
    const lighting = await newIssue('Street lighting');

    const list = await request(http)
      .get('/v1/staff/issues')
      .query({ limit: 100 })
      .set(as('viewer'))
      .expect(200);
    const ids = list.body.items.map((item: { id: string }) => item.id);
    expect(ids).toEqual(expect.arrayContaining([roads, lighting]));

    const detail = await request(http)
      .get(`/v1/staff/issues/${roads}`)
      .set(as('viewer'))
      .expect(200);
    // Nothing to offer: the dashboard hides every action button for a viewer.
    expect(detail.body.allowedTransitions).toEqual([]);
    await request(http).get('/v1/staff/dashboard/summary').set(as('viewer')).expect(200);
    await request(http).get('/v1/staff/field-roles').set(as('viewer')).expect(200);

    const version = detail.body.version;
    const refused = [
      request(http).post(`/v1/staff/issues/${roads}/status`).send({ to: 'acknowledged', version }),
      request(http).post(`/v1/staff/issues/${roads}/resolve`).field('note', 'x'),
      request(http)
        .post(`/v1/staff/issues/${roads}/merge`)
        .send({ intoIssueId: lighting, version }),
      request(http)
        .patch(`/v1/staff/issues/${roads}/assignment`)
        .send({ fieldRoleId: roles.get('Street lighting'), version }),
      request(http)
        .patch(`/v1/staff/issues/${roads}/classification`)
        .send({ severity: 'high', version }),
      request(http).get('/v1/staff/members'),
      request(http).post('/v1/staff/field-roles').send({}),
    ];
    for (const call of refused) {
      const response = await call.set(as('viewer')).expect(403);
      expect(response.body.error.code).toBe('FORBIDDEN');
    }

    const after = await request(http)
      .get(`/v1/staff/issues/${roads}`)
      .set(as('viewer'))
      .expect(200);
    expect(after.body).toMatchObject({ status: 'reported', version });
  });

  it('scores priority, explains it, and sorts the list by it', async () => {
    const calm = await newIssue();
    const urgent = await newIssue();

    // A new medium issue with no upvotes: severity alone.
    const before = await request(http)
      .get(`/v1/staff/issues/${calm}`)
      .set(as('manager'))
      .expect(200);
    expect(before.body.priorityScore).toBe(20);
    expect(before.body.hazards).toEqual([]);
    expect(before.body.priorityReasons).toEqual([{ code: 'severity', points: 20 }]);

    // Correcting the severity moves the issue at once.
    const raised = await request(http)
      .patch(`/v1/staff/issues/${urgent}/classification`)
      .set(as('manager'))
      .send({ severity: 'critical', version: 1 })
      .expect(200);
    expect(raised.body.priorityScore).toBe(90);
    expect(raised.body.priorityReasons[0].code).toBe('life_safety_floor');

    const list = await request(http)
      .get('/v1/staff/issues')
      .query({ sort: 'priority', limit: 100 })
      .set(as('manager'))
      .expect(200);
    const scores = list.body.items.map((item: { priorityScore: number }) => item.priorityScore);
    expect(scores).toEqual([...scores].sort((a, b) => b - a));
    const ids = list.body.items.map((item: { id: string }) => item.id);
    expect(ids.indexOf(urgent)).toBeLessThan(ids.indexOf(calm));

    // The second page continues where the first stopped.
    const first = await request(http)
      .get('/v1/staff/issues')
      .query({ sort: 'priority', limit: 1 })
      .set(as('manager'))
      .expect(200);
    const second = await request(http)
      .get('/v1/staff/issues')
      .query({ sort: 'priority', limit: 1, cursor: first.body.nextCursor })
      .set(as('manager'))
      .expect(200);
    expect(second.body.items[0].id).toBe(ids[1]);
  });

  it('orders issues of the same priority by severity, then support, then the one waiting longest', async () => {
    // Four issues on the life-safety floor, so all at 90, made in this order.
    const title = `Tie ${newId('report').slice(-8)}`;
    const tied = async (severity: 'medium' | 'critical', upvotes: number): Promise<string> => {
      const { issueId } = await db.transaction((tx) =>
        createIssueFromReport(tx, {
          reportId: newId('report'),
          refCode: newRefCode(),
          status: 'reported',
          category: 'pothole',
          severity,
          hazards: ['electrical'],
          title: { en: title },
          description: null,
          location: { lat: 33.98, lng: 35.63 },
          fieldRoleId: null,
          needsReview: false,
          reportedAt: new Date(),
          photos: [],
        }),
      );
      created.push(issueId);
      await db.update(issue).set({ upvoteCount: upvotes }).where(eq(issue.id, issueId));
      expect(await refreshIssuePriority(db, issueId)).toBe(90);
      return issueId;
    };
    const waitingLongest = await tied('medium', 0);
    const newest = await tied('medium', 0);
    const supported = await tied('medium', 5);
    const critical = await tied('critical', 0);
    const order = [critical, supported, waitingLongest, newest];

    const page = (query: object) =>
      request(http)
        .get('/v1/staff/issues')
        .query({ sort: 'priority', search: title, ...query })
        .set(as('manager'))
        .expect(200);
    const all = await page({ limit: 100 });
    expect(all.body.items.map((item: { id: string }) => item.id)).toEqual(order);

    // Page by page, the same order, with no issue twice and none skipped.
    const seen: string[] = [];
    let cursor: string | undefined;
    do {
      const { body } = await page({ limit: 1, ...(cursor ? { cursor } : {}) });
      seen.push(...body.items.map((item: { id: string }) => item.id));
      cursor = body.nextCursor ?? undefined;
    } while (cursor);
    expect(seen).toEqual(order);
  });

  it('raises the priority of an issue that only waits, on the hourly refresh', async () => {
    const id = await newIssue();
    const twoWeeksAgo = new Date(Date.now() - 14 * 24 * 3600_000);
    await db
      .update(issue)
      .set({ reportedAt: twoWeeksAgo })
      .where(inArray(issue.id, [id]));

    expect(await refreshOpenPriorities(db)).toBeGreaterThanOrEqual(1);

    const [row] = await db
      .select({ score: issue.priorityScore, version: issue.version })
      .from(issue)
      .where(eq(issue.id, id));
    // 20 for a medium severity, 15 for two weeks of waiting. The version is untouched.
    expect(row).toEqual({ score: 35, version: 1 });
    expect(await refreshOpenPriorities(db)).toBe(0);
  });

  it('does not undo a change saved while the hourly refresh was at work', async () => {
    const id = await newIssue();
    const twoWeeksAgo = new Date(Date.now() - 14 * 24 * 3600_000);
    await db.update(issue).set({ reportedAt: twoWeeksAgo }).where(eq(issue.id, id));
    const scoreOf = async () =>
      (await db.select({ score: issue.priorityScore }).from(issue).where(eq(issue.id, id)))[0]!
        .score;

    let hourly: Promise<number> | undefined;
    let withSupporters = 0;
    await db.transaction(async (tx) => {
      // Forty residents support the issue: saved with its new score, not committed yet.
      await tx.update(issue).set({ upvoteCount: 40 }).where(eq(issue.id, id));
      withSupporters = (await refreshIssuePriority(tx, id))!;
      // The hourly refresh starts now and reads the issue as it was before that change.
      hourly = refreshOpenPriorities(db);
      await new Promise((resolve) => setTimeout(resolve, 600));
    });
    await hourly;
    // 35 without the supporters (see the test above): what the refresh read must not win.
    expect(withSupporters).toBeGreaterThan(35);
    expect(await scoreOf()).toBe(withSupporters);
  });

  it('shows the manager an issue the AI thinks may be the same, until it is closed', async () => {
    const original = await newIssue();
    const repeat = await newIssue();
    await db.insert(issueEvent).values({
      issueId: repeat,
      type: 'note',
      actorType: 'system',
      data: { reason: 'POSSIBLE_DUPLICATE', possibleDuplicateOf: original, confidence: 0.6 },
    });

    const open = await request(http)
      .get(`/v1/staff/issues/${repeat}`)
      .set(as('manager'))
      .expect(200);
    expect(open.body.possibleDuplicateOf).toBe(original);
    expect(open.body.history[0]).toMatchObject({ type: 'note', reason: 'POSSIBLE_DUPLICATE' });

    const merged = await request(http)
      .post(`/v1/staff/issues/${repeat}/merge`)
      .set(as('manager'))
      .send({ intoIssueId: original, version: 1 })
      .expect(200);
    expect(merged.body).toMatchObject({ duplicateOf: original, possibleDuplicateOf: null });
    expect(
      (await request(http).get(`/v1/staff/issues/${original}`).set(as('manager')).expect(200)).body
        .possibleDuplicateOf,
    ).toBeNull();
  });

  it('stops suggesting an issue that was closed or is not in this municipality', async () => {
    const suggestionFor = async (possibleDuplicateOf: string) => {
      const repeat = await newIssue();
      await db.insert(issueEvent).values({
        issueId: repeat,
        type: 'note',
        actorType: 'system',
        data: { reason: 'POSSIBLE_DUPLICATE', possibleDuplicateOf, confidence: 0.6 },
      });
      const { body } = await request(http)
        .get(`/v1/staff/issues/${repeat}`)
        .set(as('manager'))
        .expect(200);
      return body.possibleDuplicateOf;
    };

    const original = await newIssue();
    expect(await suggestionFor(original)).toBe(original);
    await db.update(issue).set({ status: 'rejected' }).where(eq(issue.id, original));
    expect(await suggestionFor(original)).toBeNull();
    expect(await suggestionFor(newId('issue'))).toBeNull();
  });

  it('lets a manager see every issue, filtered', async () => {
    const lighting = await newIssue('Street lighting');

    const list = await request(http)
      .get('/v1/staff/issues')
      .query({ status: 'reported', fieldRoleId: roles.get('Street lighting'), limit: 100 })
      .set(as('manager'))
      .expect(200);

    expect(list.body.items.map((item: { id: string }) => item.id)).toContain(lighting);
    for (const item of list.body.items) {
      expect(item).toMatchObject({ status: 'reported', fieldRoleId: roles.get('Street lighting') });
    }
  });

  it('pages through issues without repeats', async () => {
    const seen = new Set<string>();
    let cursor: string | null = null;
    let pages = 0;
    do {
      const query: Record<string, unknown> = {
        limit: 2,
        sort: 'most_upvoted',
        ...(cursor ? { cursor } : {}),
      };
      const page = await request(http)
        .get('/v1/staff/issues')
        .query(query)
        .set(as('manager'))
        .expect(200);
      for (const item of page.body.items) {
        expect(seen.has(item.id)).toBe(false);
        seen.add(item.id);
      }
      cursor = page.body.nextCursor;
      pages++;
    } while (cursor && pages < 50);
    expect(seen.size).toBeGreaterThan(2);
  });

  it('moves an issue along with version checks and history', async () => {
    const id = await newIssue();
    const before = await request(http).get(`/v1/staff/issues/${id}`).set(as('roads')).expect(200);
    expect(before.body).toMatchObject({ status: 'reported', version: 1 });
    expect(before.body.allowedTransitions).toContain('acknowledged');
    // Rejecting is a manager's call.
    expect(before.body.allowedTransitions).not.toContain('rejected');

    const moved = await request(http)
      .post(`/v1/staff/issues/${id}/status`)
      .set(as('roads'))
      .send({ to: 'acknowledged', version: 1, note: 'On it' })
      .expect(200);
    expect(moved.body).toMatchObject({ status: 'acknowledged', version: 2 });
    expect(moved.body.history[0]).toMatchObject({
      type: 'status_changed',
      fromStatus: 'reported',
      toStatus: 'acknowledged',
      actorType: 'staff',
      note: 'On it',
    });

    const stale = await request(http)
      .post(`/v1/staff/issues/${id}/status`)
      .set(as('roads'))
      .send({ to: 'in_progress', version: 1 })
      .expect(409);
    expect(stale.body.error).toMatchObject({
      code: 'VERSION_CONFLICT',
      details: { sentVersion: 1, currentVersion: 2 },
    });

    // The change is waiting in the outbox for the worker to copy to the index.
    const pending = await db.select().from(outbox).where(eq(outbox.aggregateId, id));
    expect(pending.length).toBeGreaterThanOrEqual(2);
  });

  it('refuses moves the rules do not allow', async () => {
    const id = await newIssue();

    const officerReject = await request(http)
      .post(`/v1/staff/issues/${id}/status`)
      .set(as('roads'))
      .send({ to: 'rejected', version: 1 })
      .expect(422);
    expect(officerReject.body.error).toMatchObject({
      code: 'INVALID_TRANSITION',
      details: { from: 'reported', to: 'rejected' },
    });

    const resolveWithoutPhoto = await request(http)
      .post(`/v1/staff/issues/${id}/status`)
      .set(as('manager'))
      .send({ to: 'resolved', version: 1 })
      .expect(422);
    expect(resolveWithoutPhoto.body.error.details.reason).toBe('RESOLVE_NEEDS_PHOTO');

    await request(http)
      .post(`/v1/staff/issues/${id}/status`)
      .set(as('manager'))
      .send({ to: 'rejected', version: 1, note: 'Not municipal property' })
      .expect(200);
  });

  it('resolves with a photo of the fix', async () => {
    const id = await newIssue();
    for (const [to, version] of [
      ['acknowledged', 1],
      ['in_progress', 2],
    ] as const) {
      await request(http)
        .post(`/v1/staff/issues/${id}/status`)
        .set(as('roads'))
        .send({ to, version })
        .expect(200);
    }

    const missing = await request(http)
      .post(`/v1/staff/issues/${id}/resolve`)
      .set(as('roads'))
      .field('note', 'Filled')
      .field('version', '3')
      .expect(400);
    expect(missing.body.error.details.fields[0]).toMatchObject({
      path: 'photos',
      code: 'REQUIRED',
    });

    const resolved = await request(http)
      .post(`/v1/staff/issues/${id}/resolve`)
      .set(as('roads'))
      .field('note', 'Filled and compacted')
      .field('version', '3')
      .attach('photos', JPEG, 'after.jpg')
      .expect(200);
    expect(resolved.body).toMatchObject({ status: 'resolved', version: 4 });
    expect(resolved.body.resolvedAt).not.toBeNull();
    expect(resolved.body.media).toEqual([
      expect.objectContaining({
        kind: 'resolution',
        url: expect.stringMatching(/^\/v1\/media\/resolutions\//),
      }),
    ]);
    photoUrls.push(resolved.body.media[0].url);
    const photo = await request(http).get(resolved.body.media[0].url).expect(200);
    expect(Buffer.compare(photo.body, JPEG)).toBe(0);

    // The worker is asked for the AI's opinion on the photos; until it answers, none.
    expect(resolved.body.resolutionCheck).toBeNull();
    const jobs = app.get<Queue>(getQueueToken(QUEUES.verification));
    const queued = await jobs.getJobs(['waiting', 'delayed', 'active', 'completed']);
    const mine = queued.filter((job) => job.data.issueId === id);
    expect(mine.map((job) => job.data)).toEqual([
      expect.objectContaining({ municipalityId: 'mun_demo', issueId: id }),
    ]);
    // A busy AI is asked again for about two hours, not three times in fifteen seconds.
    expect(mine[0]!.opts.attempts).toBe(AI_OPINION_JOB_OPTIONS.attempts);
    expect(mine[0]!.opts.backoff).toEqual(AI_OPINION_JOB_OPTIONS.backoff);
    // What the worker writes once the AI answered: an opinion, the issue stays resolved.
    await db.insert(issueEvent).values({
      issueId: id,
      type: 'note',
      actorType: 'system',
      data: { reason: 'RESOLUTION_CHECK', verdict: 'not_resolved', confidence: 0.9 },
    });
    const checked = await request(http)
      .get(`/v1/staff/issues/${id}`)
      .set(as('manager'))
      .expect(200);
    expect(checked.body).toMatchObject({
      status: 'resolved',
      resolutionCheck: { verdict: 'not_resolved', confidence: 0.9 },
    });
  });

  it('lets only a manager route and assign, to real staff only', async () => {
    const id = await newIssue();
    const me = await request(http).get('/v1/auth/me').set(as('lighting')).expect(200);

    await request(http)
      .patch(`/v1/staff/issues/${id}/assignment`)
      .set(as('roads'))
      .send({ assigneeId: me.body.id, version: 1 })
      .expect(403);

    const unknown = await request(http)
      .patch(`/v1/staff/issues/${id}/assignment`)
      .set(as('manager'))
      .send({ assigneeId: 'acc_00000000000000000000000000', version: 1 })
      .expect(400);
    expect(unknown.body.error.details.fields[0]).toMatchObject({
      path: 'assigneeId',
      code: 'INVALID_VALUE',
    });

    const assigned = await request(http)
      .patch(`/v1/staff/issues/${id}/assignment`)
      .set(as('manager'))
      .send({ fieldRoleId: roles.get('Street lighting'), assigneeId: me.body.id, version: 1 })
      .expect(200);
    expect(assigned.body).toMatchObject({ assigneeId: me.body.id, version: 2 });
    expect(assigned.body.history[0].type).toBe('assigned');

    // Now routed to lighting: the lighting officer sees it, the roads officer does not.
    await request(http).get(`/v1/staff/issues/${id}`).set(as('lighting')).expect(200);
    await request(http).get(`/v1/staff/issues/${id}`).set(as('roads')).expect(404);
  });

  it('lets staff correct the category and severity, clearing the review flag', async () => {
    const id = await newIssue();
    await db
      .update(issue)
      .set({ needsReview: true })
      .where(inArray(issue.id, [id]));

    const empty = await request(http)
      .patch(`/v1/staff/issues/${id}/classification`)
      .set(as('roads'))
      .send({ version: 1 })
      .expect(400);
    expect(empty.body.error.code).toBe('VALIDATION_FAILED');

    const fixed = await request(http)
      .patch(`/v1/staff/issues/${id}/classification`)
      .set(as('roads'))
      .send({ severity: 'critical', version: 1 })
      .expect(200);
    expect(fixed.body).toMatchObject({
      category: 'pothole',
      severity: 'critical',
      needsReview: false,
      version: 2,
    });
    expect(fixed.body.history[0]).toMatchObject({ type: 'classified', actorType: 'staff' });

    const stale = await request(http)
      .patch(`/v1/staff/issues/${id}/classification`)
      .set(as('manager'))
      .send({ category: 'sidewalk', version: 1 })
      .expect(409);
    expect(stale.body.error.code).toBe('VERSION_CONFLICT');

    // An officer of another team cannot see it, so cannot change it.
    await request(http)
      .patch(`/v1/staff/issues/${id}/classification`)
      .set(as('lighting'))
      .send({ category: 'sidewalk', version: 2 })
      .expect(404);
  });

  it('lets staff correct the hazards the AI saw, which moves the priority at once', async () => {
    const id = await newIssue();
    const correct = (body: object) =>
      request(http).patch(`/v1/staff/issues/${id}/classification`).set(as('roads')).send(body);

    // A bare wire the AI did not see: a hazard that can kill lifts the issue to the floor.
    const raised = await correct({ hazards: ['electrical', 'electrical'], version: 1 }).expect(200);
    expect(raised.body).toMatchObject({
      hazards: ['electrical'],
      category: 'pothole',
      severity: 'medium',
      priorityScore: 90,
      version: 2,
    });
    expect(raised.body.priorityReasons[0].code).toBe('life_safety_floor');

    // Nothing dangerous after all: the list is emptied, and the score is the severity's alone.
    const cleared = await correct({ hazards: [], severity: 'low', version: 2 }).expect(200);
    expect(cleared.body).toMatchObject({ hazards: [], severity: 'low', version: 3 });
    expect(cleared.body.priorityReasons.map((r: { code: string }) => r.code)).toEqual(['severity']);

    // A correction of the severity alone leaves the hazards as they are.
    await correct({ hazards: ['flooding'], version: 3 }).expect(200);
    const kept = await correct({ severity: 'medium', version: 4 }).expect(200);
    expect(kept.body.hazards).toEqual(['flooding']);

    const unknown = await correct({ hazards: ['dragons'], version: 5 }).expect(400);
    expect(unknown.body.error.details.fields[0].path).toBe('hazards.0');

    // The history keeps what the list was before, as for the category and the severity.
    const events = await db
      .select({ data: issueEvent.data })
      .from(issueEvent)
      .where(and(eq(issueEvent.issueId, id), eq(issueEvent.type, 'classified')))
      .orderBy(issueEvent.id);
    expect(events.map((event) => event.data)).toEqual([
      {
        category: 'pothole',
        severity: 'medium',
        hazards: ['electrical'],
        previous: { category: 'pothole', severity: 'medium', hazards: [] },
      },
      {
        category: 'pothole',
        severity: 'low',
        hazards: [],
        previous: { category: 'pothole', severity: 'medium', hazards: ['electrical'] },
      },
      {
        category: 'pothole',
        severity: 'low',
        hazards: ['flooding'],
        previous: { category: 'pothole', severity: 'low', hazards: [] },
      },
      // The hazards were not part of this correction.
      {
        category: 'pothole',
        severity: 'medium',
        previous: { category: 'pothole', severity: 'low' },
      },
    ]);
  });

  it('merges a duplicate into the kept issue, moving its supporters and reports', async () => {
    const dupe = await newIssue();
    const kept = await newIssue();

    const plain = await request(http)
      .post(`/v1/staff/issues/${dupe}/status`)
      .set(as('manager'))
      .send({ to: 'duplicate', version: 1 })
      .expect(422);
    expect(plain.body.error.details.reason).toBe('DUPLICATE_NEEDS_TARGET');

    await request(http)
      .post(`/v1/staff/issues/${dupe}/merge`)
      .set(as('roads'))
      .send({ intoIssueId: kept, version: 1 })
      .expect(403);
    const self = await request(http)
      .post(`/v1/staff/issues/${dupe}/merge`)
      .set(as('manager'))
      .send({ intoIssueId: dupe, version: 1 })
      .expect(400);
    expect(self.body.error.details.fields[0]).toMatchObject({
      path: 'intoIssueId',
      code: 'INVALID_VALUE',
    });

    const merged = await request(http)
      .post(`/v1/staff/issues/${dupe}/merge`)
      .set(as('manager'))
      .send({ intoIssueId: kept, version: 1, note: 'Same pothole' })
      .expect(200);
    expect(merged.body).toMatchObject({
      status: 'duplicate',
      duplicateOf: kept,
      allowedTransitions: [],
      version: 2,
    });
    expect(merged.body.history[0]).toMatchObject({ toStatus: 'duplicate', note: 'Same pothole' });

    const after = await request(http)
      .get(`/v1/staff/issues/${kept}`)
      .set(as('manager'))
      .expect(200);
    expect(after.body).toMatchObject({ upvoteCount: 1, version: 2, duplicateOf: null });
    expect(after.body.history[0]).toMatchObject({ type: 'upvoted', actorType: 'staff' });
    const reports = await db
      .select({ issueId: issueReport.issueId })
      .from(issueReport)
      .where(inArray(issueReport.issueId, [dupe, kept]));
    expect(reports.map((row) => row.issueId)).toEqual([kept, kept]);

    // The duplicate is closed: nothing can be merged into it.
    const third = await newIssue();
    const intoClosed = await request(http)
      .post(`/v1/staff/issues/${third}/merge`)
      .set(as('manager'))
      .send({ intoIssueId: dupe, version: 1 })
      .expect(400);
    expect(intoClosed.body.error.details.fields[0].path).toBe('intoIssueId');
  });

  it('gives dashboard numbers with every status present', async () => {
    const summary = await request(http)
      .get('/v1/staff/dashboard/summary')
      .set(as('manager'))
      .expect(200);

    expect(Object.keys(summary.body.byStatus).sort()).toEqual(
      [
        'acknowledged',
        'cant_fix',
        'duplicate',
        'in_progress',
        'rejected',
        'reported',
        'resolved',
      ].sort(),
    );
    expect(summary.body.byStatus.reported).toBeGreaterThan(0);
    expect(typeof summary.body.needsReview).toBe('number');
  });

  it('answers a cursor from another sort with a code, not a server error', async () => {
    const first = await request(http)
      .get('/v1/staff/issues')
      .query({ limit: 1 })
      .set(as('manager'))
      .expect(200);

    const response = await request(http)
      .get('/v1/staff/issues')
      .query({ limit: 1, sort: 'most_upvoted', cursor: first.body.nextCursor })
      .set(as('manager'))
      .expect(400);
    expect(response.body.error.details.fields[0]).toMatchObject({
      path: 'cursor',
      code: 'INVALID_FORMAT',
    });
  });

  it('shuts a deactivated staff member out of the team routes too', async () => {
    const me = await request(http).get('/v1/auth/me').set(as('lighting')).expect(200);
    await db.update(staff).set({ active: false }).where(eq(staff.accountId, me.body.id));
    try {
      await request(http).get('/v1/staff/field-roles').set(as('lighting')).expect(403);
      await request(http).get('/v1/staff/issues').set(as('lighting')).expect(403);
    } finally {
      await db.update(staff).set({ active: true }).where(eq(staff.accountId, me.body.id));
    }
  });

  it('keeps the platform admin out of municipality work', async () => {
    const response = await request(http).get('/v1/staff/issues').set(as('admin')).expect(403);
    expect(response.body.error.code).toBe('FORBIDDEN');
  });

  it('manages field roles and lists staff (manager only)', async () => {
    const roleList = await request(http).get('/v1/staff/field-roles').set(as('roads')).expect(200);
    expect(roleList.body.items.length).toBeGreaterThanOrEqual(3);

    await request(http)
      .post('/v1/staff/field-roles')
      .set(as('roads'))
      .send({ name: { en: 'Parks' }, description: { en: 'Trees and parks' } })
      .expect(403);

    const createdRole = await request(http)
      .post('/v1/staff/field-roles')
      .set(as('manager'))
      .send({
        name: { en: 'Parks', ar: 'الحدائق' },
        description: { en: 'Trees and parks' },
        categories: ['fallen_tree'],
      })
      .expect(201);
    expect(createdRole.body).toMatchObject({
      name: { en: 'Parks', ar: 'الحدائق' },
      active: true,
      memberCount: 0,
    });

    const deactivated = await request(http)
      .patch(`/v1/staff/field-roles/${createdRole.body.id}`)
      .set(as('manager'))
      .send({ active: false })
      .expect(200);
    expect(deactivated.body.active).toBe(false);
    await db.delete(fieldRole).where(eq(fieldRole.id, createdRole.body.id));

    const members = await request(http).get('/v1/staff/members').set(as('manager')).expect(200);
    expect(members.body.items.map((m: { email: string }) => m.email)).toEqual(
      expect.arrayContaining([SEEDED.manager, SEEDED.roads]),
    );
  });
});
