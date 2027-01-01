import type { INestApplication } from '@nestjs/common';
import {
  STATUS_NOTICE_TOPIC,
  TenantDbProvider,
  and,
  createIssueFromReport,
  deleteStaleFollowers,
  desc,
  eq,
  followerToken,
  followersToNotify,
  inArray,
  mainSchema,
  markNotified,
  municipalitySchema,
  newId,
  newRefCode,
  syncIssueIndex,
  type MainDb,
  type MunicipalityDb,
} from '@nit/db';
import { Mailer, type MailMessage } from '@nit/mail';
import {
  DAY_MS,
  FOLLOWER_EMAIL_JOB_OPTIONS,
  FOLLOWS_PER_DAY,
  QUEUES,
  redisConnection,
  statusNoticeJobId,
  type IssueStatus,
} from '@nit/shared';
import { Queue } from 'bullmq';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
// The worker's own processors, run in-process: this test plays the worker's part.
import { MunicipalitiesRepository } from '../../worker/src/municipalities/municipalities.repository.js';
import { CleanupProcessor } from '../../worker/src/processors/cleanup.processor.js';
import { IndexSyncProcessor } from '../../worker/src/processors/index-sync.processor.js';
import { NotificationsProcessor } from '../../worker/src/processors/notifications.processor.js';
import { ENV, type Env } from '../src/config/env.js';
import { MAIN_DB } from '../src/infra/database/database.module.js';
import { SEEDED, signIn, startApp } from './support/app.js';

const { issueFollower, issueIndex } = mainSchema;
const { issue, outbox } = municipalitySchema;
const MUNICIPALITY = 'mun_demo';

class RecordingMailer extends Mailer {
  sent: MailMessage[] = [];
  /** Addresses whose next email fails, as with an SMTP server that is down. */
  readonly failing = new Set<string>();

  async send(message: MailMessage): Promise<void> {
    if (this.failing.delete(message.to)) throw new Error('Email not sent: ETIMEDOUT');
    this.sent.push(message);
  }
}

describe('Following an issue by email (e2e)', () => {
  let app: INestApplication;
  let http: ReturnType<INestApplication['getHttpServer']>;
  let mainDb: MainDb;
  let db: MunicipalityDb;
  let secret: string;
  let device: string;
  let manager: { Authorization: string };
  let notices: NotificationsProcessor;
  let indexSync: { handle(payload: { municipalityId: string }): Promise<unknown> };
  let queues: Queue[];
  const mailer = new RecordingMailer();
  const issues: string[] = [];
  const address = (name: string) => `${name}-${Date.now().toString(36)}@followers.test`;

  beforeAll(async () => {
    app = await startApp();
    http = app.getHttpServer();
    mainDb = app.get(MAIN_DB);
    secret = app.get<Env>(ENV).MEDIA_URL_SECRET;
    const tenants = app.get(TenantDbProvider);
    db = await tenants.forMunicipality(MUNICIPALITY);
    const connection = redisConnection(app.get<Env>(ENV).REDIS_URL);
    queues = [QUEUES.indexSync, QUEUES.notifications].map(
      (name) => new Queue(name, { connection }),
    );
    const active = new MunicipalitiesRepository(mainDb, tenants);
    indexSync = new IndexSyncProcessor(mainDb, tenants, active, queues[0]!, queues[1]!) as never;
    const links = {
      PUBLIC_ISSUE_URL: 'https://app.test/resident?issue={issueId}',
      UNSUBSCRIBE_URL: 'https://app.test/unsubscribe?token={token}',
      MEDIA_URL_SECRET: secret,
      STILL_THERE_AFTER_DAYS: 14,
    };
    notices = new NotificationsProcessor(mainDb, tenants, mailer, links, active);
    device = (await request(http).post('/v1/devices').expect(201)).body.deviceId as string;
    manager = { Authorization: `Bearer ${(await signIn(app, SEEDED.manager)).accessToken}` };
  });

  afterAll(async () => {
    await mainDb.delete(issueFollower).where(inArray(issueFollower.issueId, issues));
    await db.delete(outbox).where(inArray(outbox.aggregateId, issues));
    await db.delete(issue).where(inArray(issue.id, issues));
    await mainDb.delete(issueIndex).where(inArray(issueIndex.issueId, issues));
    for (const job of await queues[1]!.getJobs(['waiting'])) await job.remove();
    await Promise.all(queues.map((queue) => queue.close()));
    await app.close();
  });

  async function newIssue(status: IssueStatus = 'reported'): Promise<string> {
    const { issueId } = await db.transaction((tx) =>
      createIssueFromReport(tx, {
        reportId: newId('report'),
        refCode: newRefCode(),
        status,
        category: 'streetlight',
        severity: 'low',
        title: { en: 'Follow test light', ar: 'إنارة للمتابعة' },
        description: null,
        location: { lat: 33.962 + Math.random() * 0.035, lng: 35.602 + Math.random() * 0.055 },
        fieldRoleId: null,
        needsReview: false,
        reportedAt: new Date(),
        photos: [],
      }),
    );
    issues.push(issueId);
    await syncIssueIndex({ mainDb, tenantDb: db, municipalityId: MUNICIPALITY });
    return issueId;
  }

  const follow = (issueId: string, body: object, who: string = device) =>
    request(http).post(`/v1/issues/${issueId}/followers`).set('X-Device-Id', who).send(body);
  const followersOf = (issueId: string) =>
    mainDb.select().from(issueFollower).where(eq(issueFollower.issueId, issueId));
  const unsubscribe = (token: string) =>
    request(http).post('/v1/followers/unsubscribe').send({ token });

  /**
   * Staff move the issue, and the worker's index sync turns the outbox row of the change
   * into a job on the `notifications` queue. Returns that job's payload.
   */
  async function staffMove(issueId: string, to: IssueStatus, note?: string) {
    const detail = await request(http).get(`/v1/staff/issues/${issueId}`).set(manager).expect(200);
    await request(http)
      .post(`/v1/staff/issues/${issueId}/status`)
      .set(manager)
      .send({ to, version: detail.body.version as number, ...(note ? { note } : {}) })
      .expect(200);
    return noticeOf(issueId, to);
  }

  /** The `notifications` job of the newest status change of an issue. */
  async function noticeOf(issueId: string, to: IssueStatus) {
    const [change] = await db
      .select()
      .from(outbox)
      .where(and(eq(outbox.aggregateId, issueId), eq(outbox.topic, STATUS_NOTICE_TOPIC)))
      .orderBy(desc(outbox.id));
    await indexSync.handle({ municipalityId: MUNICIPALITY });
    // The worker died before it marked the row published: read again, it is still one job.
    await db.update(outbox).set({ publishedAt: null }).where(eq(outbox.id, change!.id));
    await indexSync.handle({ municipalityId: MUNICIPALITY });
    const queued = await queues[1]!.getJobs(['waiting']);
    const mine = queued.filter((job) => job.data.issueId === issueId && job.data.status === to);
    expect(mine.map((job) => job.id)).toEqual([statusNoticeJobId(MUNICIPALITY, change!.id)]);
    // A mail server is down for minutes, not seconds: the job waits a minute, then twice as
    // long each time, and covers about two hours before it is left with the failed jobs.
    const { attempts, backoff } = mine[0]!.opts;
    expect({ attempts, backoff }).toEqual({
      attempts: FOLLOWER_EMAIL_JOB_OPTIONS.attempts,
      backoff: FOLLOWER_EMAIL_JOB_OPTIONS.backoff,
    });
    mailer.sent = [];
    return mine[0]!.data as Parameters<NotificationsProcessor['handle']>[0];
  }

  it('accepts a follow the same way twice, and refuses one that cannot be kept', async () => {
    const id = await newIssue();
    const email = address('Layla');
    const first = await follow(id, { email, locale: 'fr' }).expect(202);
    const second = await follow(id, { email: email.toUpperCase(), locale: 'en' }).expect(202);
    const accepted = { accepted: true, confirmationNeeded: false };
    expect([first.body, second.body]).toEqual([accepted, accepted]);
    const rows = await followersOf(id);
    expect(rows).toMatchObject([
      { municipalityId: MUNICIPALITY, email: email.toLowerCase(), locale: 'fr', notifiedChange: 0 },
    ]);
    // Only a hash of the unsubscribe token is stored.
    expect(JSON.stringify(rows)).not.toContain(followerToken(secret, rows[0]!.id));

    await request(http).post(`/v1/issues/${id}/followers`).send({ email: 'a@b.org' }).expect(401);
    const bad = await follow(id, { email: 'nope', locale: 'de', extra: 1 }).expect(400);
    const fields = bad.body.error.details.fields as { path: string; code: string }[];
    expect(fields.map((field) => `${field.path} ${field.code}`).sort()).toEqual([
      ' UNKNOWN_FIELD',
      'email INVALID_FORMAT',
      'locale INVALID_VALUE',
    ]);
    for (const closed of [newId('issue'), await newIssue('rejected'), await newIssue('resolved')]) {
      const refused = await follow(closed, { email: 'a@b.org' }).expect(404);
      expect(refused.body.error.code).toBe('NOT_FOUND');
    }
  });

  it(`stops a device after ${FOLLOWS_PER_DAY} follow requests in a day`, async () => {
    const id = await newIssue();
    const busy = (await request(http).post('/v1/devices').expect(201)).body.deviceId as string;
    for (let n = 0; n < FOLLOWS_PER_DAY; n += 1) {
      await follow(id, { email: address(`n${n}`) }, busy).expect(202);
    }
    const refused = await follow(id, { email: address('one-more') }, busy).expect(429);
    expect(refused.body.error.code).toBe('RATE_LIMITED');
    expect(Number(refused.headers['retry-after'])).toBeGreaterThan(0);
  });

  it('emails every follower exactly once per status change, in their language', async () => {
    const id = await newIssue();
    const [layla, marc] = [address('layla'), address('marc')];
    await follow(id, { email: layla, locale: 'ar' }).expect(202);
    await follow(id, { email: marc, locale: 'fr' }).expect(202);
    const moved = await staffMove(id, 'acknowledged', 'INTERNAL: call the contractor first');
    // One address fails the first time: the retry reaches that one only.
    mailer.failing.add(marc);
    await expect(notices.handle(moved)).rejects.toThrow('1 of 2 emails not sent');
    expect(await notices.handle(moved)).toEqual({ sent: 1, removed: 0 });
    // The job runs once more (the outbox row was read twice): nobody is emailed twice.
    expect(await notices.handle(moved)).toEqual({ sent: 0, removed: 0 });
    expect(mailer.sent.map((mail) => mail.to)).toEqual([layla, marc]);
    const [toLayla, toMarc] = mailer.sent as [MailMessage, MailMessage];
    expect(toLayla.text).toContain('إنارة للمتابعة\nاطّلعت البلدية على البلاغ');
    expect(toMarc.text).toContain(`pris connaissance`);
    expect(toMarc.text).toContain(`https://app.test/resident?issue=${id}`);
    expect(toLayla.text + toMarc.text).not.toContain('contractor');

    // The next change is one more email each; an older change arriving late is none.
    expect(await notices.handle(await staffMove(id, 'in_progress'))).toMatchObject({ sent: 2 });
    expect(await notices.handle(moved)).toEqual({ sent: 0, removed: 0 });
    expect(mailer.sent).toHaveLength(2);
  });

  it('keeps the newest change a follower was emailed about when an older job ends later', async () => {
    const id = await newIssue();
    await follow(id, { email: address('race') }).expect(202);
    const [row] = await followersOf(id);
    const token = followerToken(secret, row!.id);
    // Two jobs read the follower before either wrote: the newer change is recorded first.
    await markNotified(mainDb, row!.id, token, 7);
    await markNotified(mainDb, row!.id, token, 5);
    expect((await followersOf(id))[0]!.notifiedChange).toBe(7);
    // So a second run of the newer job finds nobody left to email.
    expect(await followersToNotify(mainDb, id, 7)).toHaveLength(0);
  });

  it('ends one follow from the link in an email, and deletes all when the issue closes', async () => {
    const id = await newIssue();
    const [stays, leaves] = [address('stays'), address('leaves')];
    await follow(id, { email: stays, locale: 'en' }).expect(202);
    await follow(id, { email: leaves, locale: 'en' }).expect(202);
    await notices.handle(await staffMove(id, 'acknowledged'));
    const text = mailer.sent.find((mail) => mail.to === leaves)!.text;
    const token = /https:\/\/app\.test\/unsubscribe\?token=(\S+)/.exec(text)![1]!;

    // Used once, used twice, or never issued: the same answer, and nobody else is touched.
    for (const used of [token, token, 'x'.repeat(43)]) {
      expect((await unsubscribe(used).expect(200)).body).toEqual({ unsubscribed: true });
      expect((await followersOf(id)).map((row) => row.email)).toEqual([stays]);
    }
    const malformed = await unsubscribe('short').expect(400);
    expect(malformed.body.error.details.fields[0]).toMatchObject({ path: 'token' });

    // Closed for good: one last email, without a link to a page that is gone.
    expect(await notices.handle(await staffMove(id, 'cant_fix'))).toEqual({ sent: 1, removed: 1 });
    expect(mailer.sent.map((mail) => mail.to)).toEqual([stays]);
    expect(mailer.sent[0]?.text).not.toContain('/resident?issue=');
    expect(await followersOf(id)).toHaveLength(0);
  });

  it('moves the followers of a merged issue to the one that is kept', async () => {
    const [merged, kept] = [await newIssue(), await newIssue()];
    const [onlyMerged, both] = [address('only-merged'), address('both')];
    await follow(merged, { email: onlyMerged, locale: 'en' }).expect(202);
    await follow(merged, { email: both, locale: 'fr' }).expect(202);
    await follow(kept, { email: both, locale: 'ar' }).expect(202);

    const detail = await request(http).get(`/v1/staff/issues/${merged}`).set(manager).expect(200);
    await request(http)
      .post(`/v1/staff/issues/${merged}/merge`)
      .set(manager)
      .send({ intoIssueId: kept, version: detail.body.version as number })
      .expect(200);
    const notice = await noticeOf(merged, 'duplicate');
    expect(await notices.handle(notice)).toEqual({ sent: 2, removed: 1, moved: 1 });

    // The last email about the merged report says where its news comes from now.
    const toMoved = mailer.sent.find((mail) => mail.to === onlyMerged)!;
    expect(toMoved.text).toContain('merged with another report');
    expect(toMoved.text).toContain(`https://app.test/resident?issue=${kept}`);
    expect(toMoved.text).not.toContain(`issue=${merged}`);

    // Nobody follows the merged issue any more; the kept one has each address once, in the
    // language it chose there.
    expect(await followersOf(merged)).toHaveLength(0);
    const now = (await followersOf(kept)).map((row) => `${row.email} ${row.locale}`).sort();
    expect(now).toEqual([`${onlyMerged} en`, `${both} ar`].sort());
    // The job runs again: nothing is sent or moved twice.
    expect(await notices.handle(notice)).toEqual({ sent: 0, removed: 0, moved: 0 });

    // The next change of the kept issue reaches both, once each.
    expect(await notices.handle(await staffMove(kept, 'acknowledged'))).toMatchObject({ sent: 2 });
    expect(mailer.sent.map((mail) => mail.to).sort()).toEqual([onlyMerged, both].sort());
  });

  it('moves the others at a merge while one address takes no email, and a follow confirmed on either counts', async () => {
    const [merged, kept] = [await newIssue(), await newIssue()];
    const [fine, refused, pending] = [address('fine'), address('refused'), address('pending')];
    // A device of its own: the others of this file use up most of the shared one's day.
    const own = (await request(http).post('/v1/devices').expect(201)).body.deviceId as string;
    for (const email of [fine, refused, pending]) await follow(merged, { email }, own).expect(202);
    await follow(kept, { email: pending }, own).expect(202);
    // Asked to confirm on the kept issue and not done yet; confirmed on the merged one.
    await mainDb
      .update(issueFollower)
      .set({ confirmedAt: null })
      .where(and(eq(issueFollower.issueId, kept), eq(issueFollower.email, pending)));

    const detail = await request(http).get(`/v1/staff/issues/${merged}`).set(manager).expect(200);
    await request(http)
      .post(`/v1/staff/issues/${merged}/merge`)
      .set(manager)
      .send({ intoIssueId: kept, version: detail.body.version as number })
      .expect(200);
    const notice = await noticeOf(merged, 'duplicate');
    mailer.failing.add(refused);
    await expect(notices.handle(notice)).rejects.toThrow('1 of 3 emails not sent');

    // The next try still finds the one who got nothing; the others follow the kept issue.
    expect((await followersOf(merged)).map((row) => row.email)).toEqual([refused]);
    const now = await followersOf(kept);
    expect(now.map((row) => row.email).sort()).toEqual([fine, pending].sort());
    expect(now.every((row) => row.confirmedAt !== null)).toBe(true);

    mailer.sent = [];
    expect(await notices.handle(notice)).toEqual({ sent: 1, removed: 0, moved: 1 });
    expect(mailer.sent.map((mail) => mail.to)).toEqual([refused]);
    expect(await followersOf(merged)).toHaveLength(0);
  });

  it('ends the follows of a closed issue also when the emails went out in a run that died', async () => {
    const id = await newIssue();
    await follow(id, { email: address('late') }).expect(202);
    await notices.handle(await staffMove(id, 'acknowledged'));
    const closed = await staffMove(id, 'cant_fix');
    if (!('changeId' in closed)) throw new Error('not a status change');
    // The first run sent its email and recorded it, then died before it deleted anybody.
    const [row] = await followersOf(id);
    await markNotified(mainDb, row!.id, followerToken(secret, row!.id), closed.changeId);
    expect(await notices.handle(closed)).toEqual({ sent: 0, removed: 1 });
    expect(mailer.sent).toHaveLength(0);
    expect(await followersOf(id)).toHaveLength(0);
  });

  it('deletes old addresses also on a day the photo sweep fails', async () => {
    const id = await newIssue();
    await follow(id, { email: address('stale') }).expect(202);
    await mainDb
      .update(issueIndex)
      .set({ status: 'resolved', updatedAt: new Date(Date.now() - 31 * DAY_MS) })
      .where(eq(issueIndex.issueId, id));
    // The photo sweep reads every municipality's database: one that is away fails it.
    const photos = { sweep: () => Promise.reject(new Error('A municipality database is away')) };
    const municipalities = { forEachActive: async () => ({ results: [], failed: [] }) };
    const keepAll = { REPORT_RETENTION_DAYS: 0, PHOTO_RETENTION_DAYS: 0 };
    const cleanup = new CleanupProcessor(mainDb, municipalities as never, photos as never, keepAll);
    const job = { id: 'cleanup-test', data: {}, attemptsMade: 0, opts: {} };
    // The job still fails, so it is tried again and seen; the addresses are gone all the same.
    await expect(cleanup.process(job as never)).rejects.toThrow('is away');
    expect(await followersOf(id)).toHaveLength(0);
  });

  it('forgets the followers of an issue closed a month ago, and no others', async () => {
    const [open, resolved] = [await newIssue(), await newIssue()];
    await follow(open, { email: address('open') }).expect(202);
    await follow(resolved, { email: address('resolved') }).expect(202);
    const daysAgo = (days: number) => new Date(Date.now() - days * DAY_MS);
    const age = (issueId: string, days: number, status: IssueStatus) =>
      mainDb
        .update(issueIndex)
        .set({ status, updatedAt: daysAgo(days) })
        .where(eq(issueIndex.issueId, issueId));

    await age(open, 31, 'in_progress');
    await age(resolved, 29, 'resolved');
    expect(await deleteStaleFollowers(mainDb, daysAgo(30))).toBe(0);
    await age(resolved, 31, 'resolved');
    await deleteStaleFollowers(mainDb, daysAgo(30));
    expect(await followersOf(resolved)).toHaveLength(0);
    expect(await followersOf(open)).toHaveLength(1);
  });
});
