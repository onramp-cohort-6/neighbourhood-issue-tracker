import type { INestApplication } from '@nestjs/common';
import {
  TenantDbProvider,
  createIssueFromReport,
  deleteUnconfirmedFollowers,
  eq,
  followersIn,
  followersToNotify,
  inArray,
  mainSchema,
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
  FOLLOW_CONFIRMATIONS_PER_ADDRESS_PER_DAY,
  QUEUES,
  RETENTION_DAYS,
  redisConnection,
} from '@nit/shared';
import { Queue } from 'bullmq';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
// The worker's own processor, run in-process: this test plays the worker's part.
import { MunicipalitiesRepository } from '../../worker/src/municipalities/municipalities.repository.js';
import { NotificationsProcessor } from '../../worker/src/processors/notifications.processor.js';
import { ENV, type Env } from '../src/config/env.js';
import { MAIN_DB } from '../src/infra/database/database.module.js';
import { startApp } from './support/app.js';

const { issueFollower, issueIndex } = mainSchema;
const { issue, outbox } = municipalitySchema;
const MUNICIPALITY = 'mun_demo';
const CONFIRM_URL = 'https://app.test/confirm-follow?token={token}';

class RecordingMailer extends Mailer {
  sent: MailMessage[] = [];

  async send(message: MailMessage): Promise<void> {
    this.sent.push(message);
  }
}

type ConfirmJob = { confirmFollower: string };

describe('Confirming a follow from the address (e2e)', () => {
  let app: INestApplication;
  let http: ReturnType<INestApplication['getHttpServer']>;
  let mainDb: MainDb;
  let db: MunicipalityDb;
  let env: Env;
  let notices: NotificationsProcessor;
  let queue: Queue;
  const mailer = new RecordingMailer();
  const issues: string[] = [];
  const address = (name: string) =>
    `${name}-${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}@confirm.test`;

  beforeAll(async () => {
    app = await startApp();
    http = app.getHttpServer();
    mainDb = app.get(MAIN_DB);
    env = app.get<Env>(ENV);
    // The setting is read at each request: on for this file, as in a deployment that has the page.
    env.FOLLOW_CONFIRM_URL = CONFIRM_URL;
    const tenants = app.get(TenantDbProvider);
    db = await tenants.forMunicipality(MUNICIPALITY);
    queue = new Queue(QUEUES.notifications, { connection: redisConnection(env.REDIS_URL) });
    const settings = {
      PUBLIC_ISSUE_URL: 'https://app.test/resident?issue={issueId}',
      UNSUBSCRIBE_URL: 'https://app.test/unsubscribe?token={token}',
      FOLLOW_CONFIRM_URL: CONFIRM_URL,
      MEDIA_URL_SECRET: env.MEDIA_URL_SECRET,
      STILL_THERE_AFTER_DAYS: 14,
    };
    const active = new MunicipalitiesRepository(mainDb, tenants);
    notices = new NotificationsProcessor(mainDb, tenants, mailer, settings, active);
  });

  afterAll(async () => {
    env.FOLLOW_CONFIRM_URL = undefined;
    // Before the followers go: the jobs are found by them.
    for (const job of await confirmJobs()) await job.remove();
    await mainDb.delete(issueFollower).where(inArray(issueFollower.issueId, issues));
    await db.delete(outbox).where(inArray(outbox.aggregateId, issues));
    await db.delete(issue).where(inArray(issue.id, issues));
    await mainDb.delete(issueIndex).where(inArray(issueIndex.issueId, issues));
    await queue.close();
    await app.close();
  });

  async function newIssue(): Promise<string> {
    const { issueId } = await db.transaction((tx) =>
      createIssueFromReport(tx, {
        reportId: newId('report'),
        refCode: newRefCode(),
        status: 'reported',
        category: 'streetlight',
        severity: 'low',
        title: { en: 'Confirm test light', fr: 'Lampadaire à confirmer' },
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

  const newDevice = async () =>
    (await request(http).post('/v1/devices').expect(201)).body.deviceId as string;
  const follow = (issueId: string, body: object, device: string) =>
    request(http).post(`/v1/issues/${issueId}/followers`).set('X-Device-Id', device).send(body);
  const confirm = (token: string) => request(http).post('/v1/followers/confirm').send({ token });
  const followersOf = (issueId: string) =>
    mainDb.select().from(issueFollower).where(eq(issueFollower.issueId, issueId));

  /** The confirmation jobs waiting for the followers of the issues of this file. */
  async function confirmJobs() {
    const mine = issues.length
      ? await mainDb
          .select({ id: issueFollower.id })
          .from(issueFollower)
          .where(inArray(issueFollower.issueId, issues))
      : [];
    const ids = new Set(mine.map((row) => row.id));
    const queued = await queue.getJobs(['waiting', 'delayed']);
    return queued.filter((job) => ids.has((job.data as Partial<ConfirmJob>).confirmFollower ?? ''));
  }

  /** Runs, as the worker would, the confirmation jobs that wait; returns the emails they sent. */
  async function runConfirmJobs(): Promise<MailMessage[]> {
    mailer.sent = [];
    for (const job of await confirmJobs()) {
      await notices.handle(job.data as ConfirmJob);
      await job.remove();
    }
    return mailer.sent;
  }

  const tokenIn = (mail: MailMessage) =>
    /https:\/\/app\.test\/confirm-follow\?token=(\S+)/.exec(mail.text)![1]!;

  it('counts a follow at once while the setting is off, as before', async () => {
    env.FOLLOW_CONFIRM_URL = undefined;
    try {
      const id = await newIssue();
      const answer = await follow(id, { email: address('off') }, await newDevice()).expect(202);
      expect(answer.body).toEqual({ accepted: true, confirmationNeeded: false });
      const [row] = await followersOf(id);
      expect(row!.confirmedAt).toBeInstanceOf(Date);
      expect(await confirmJobs()).toHaveLength(0);
      expect(await followersToNotify(mainDb, id, 1)).toHaveLength(1);
    } finally {
      env.FOLLOW_CONFIRM_URL = CONFIRM_URL;
    }
  });

  it('sends nothing but a confirmation email to an address that has not confirmed', async () => {
    const id = await newIssue();
    const email = address('salma');
    const answer = await follow(id, { email, locale: 'fr' }, await newDevice()).expect(202);
    expect(answer.body).toEqual({ accepted: true, confirmationNeeded: true });
    const [row] = await followersOf(id);
    expect(row).toMatchObject({ email, locale: 'fr', confirmedAt: null });

    // Neither a status change nor the weekly question reaches it.
    expect(await followersToNotify(mainDb, id, 1)).toHaveLength(0);
    const weekly = await followersIn(mainDb, MUNICIPALITY);
    expect(weekly.map((follower) => follower.id)).not.toContain(row!.id);

    const jobs = await confirmJobs();
    // One job, for this follower (it also carries the ID of the request, for the logs).
    expect(jobs.map((job) => job.data.confirmFollower)).toEqual([row!.id]);
    // Tried for about two hours, like every email to a follower.
    expect(jobs[0]!.opts.attempts).toBe(FOLLOWER_EMAIL_JOB_OPTIONS.attempts);
    expect(jobs[0]!.opts.backoff).toEqual(FOLLOWER_EMAIL_JOB_OPTIONS.backoff);
    const [mail, ...more] = await runConfirmJobs();
    expect(more).toHaveLength(0);
    expect(mail!.to).toBe(email);
    expect(mail!.subject).toContain('Confirmez');
    // The report is named in the reader's language, and the only link is the confirmation link.
    expect(mail!.text).toContain('Lampadaire à confirmer');
    expect(mail!.text).toMatch(/https:\/\/app\.test\/confirm-follow\?token=[A-Za-z0-9_-]{43}/);
    expect(mail!.text).not.toContain('/unsubscribe?');
  });

  it('counts the follow once the link of the email is opened, whoever asks how often', async () => {
    const id = await newIssue();
    const email = address('omar');
    await follow(id, { email, locale: 'en' }, await newDevice()).expect(202);
    const token = tokenIn((await runConfirmJobs())[0]!);

    // Opened once, opened twice, or a token never issued: the same answer.
    for (const sent of [token, token, 'x'.repeat(43)]) {
      expect((await confirm(sent).expect(200)).body).toEqual({ confirmed: true });
    }
    const [row] = await followersOf(id);
    expect(row!.confirmedAt).toBeInstanceOf(Date);
    expect(await followersToNotify(mainDb, id, 1)).toMatchObject([{ email }]);
    const weekly = await followersIn(mainDb, MUNICIPALITY);
    expect(weekly.map((follower) => follower.id)).toContain(row!.id);
    const malformed = await confirm('short').expect(400);
    expect(malformed.body.error.details.fields[0]).toMatchObject({ path: 'token' });

    // Asking again for an address that confirmed sends no second confirmation email.
    const again = await follow(id, { email, locale: 'en' }, await newDevice()).expect(202);
    expect(again.body).toEqual({ accepted: true, confirmationNeeded: true });
    expect(await confirmJobs()).toHaveLength(0);
    expect((await followersOf(id))[0]!.confirmedAt).toEqual(row!.confirmedAt);
  });

  it(`sends one address at most ${FOLLOW_CONFIRMATIONS_PER_ADDRESS_PER_DAY} confirmation emails a day`, async () => {
    const email = address('target');
    // Asked again before confirming: the email is sent again (the first may be lost).
    const first = await newIssue();
    await follow(first, { email }, await newDevice()).expect(202);
    await follow(first, { email }, await newDevice()).expect(202);
    expect(await followersOf(first)).toHaveLength(1);
    let emails = (await runConfirmJobs()).length;
    expect(emails).toBe(2);

    // Other issues, other devices: the address still gets no more than its daily number.
    for (let n = 0; n < FOLLOW_CONFIRMATIONS_PER_ADDRESS_PER_DAY; n += 1) {
      const answer = await follow(await newIssue(), { email }, await newDevice()).expect(202);
      expect(answer.body).toEqual({ accepted: true, confirmationNeeded: true });
    }
    emails += (await runConfirmJobs()).length;
    expect(emails).toBe(FOLLOW_CONFIRMATIONS_PER_ADDRESS_PER_DAY);
    // Another address is not held back by it.
    await follow(first, { email: address('other') }, await newDevice()).expect(202);
    expect(await runConfirmJobs()).toHaveLength(1);
  });

  it('sends no confirmation email for a follow that was confirmed or ended meanwhile', async () => {
    const id = await newIssue();
    const [confirmed, gone] = [address('confirmed'), address('gone')];
    await follow(id, { email: confirmed }, await newDevice()).expect(202);
    await follow(id, { email: gone }, await newDevice()).expect(202);
    const jobs = (await confirmJobs()).map((job) => job.data as ConfirmJob);
    expect(jobs).toHaveLength(2);
    await mainDb
      .update(issueFollower)
      .set({ confirmedAt: new Date() })
      .where(eq(issueFollower.email, confirmed));
    await mainDb.delete(issueFollower).where(eq(issueFollower.email, gone));
    mailer.sent = [];
    for (const job of jobs) expect(await notices.handle(job)).toEqual({ sent: 0 });
    expect(mailer.sent).toHaveLength(0);
    for (const job of await queue.getJobs(['waiting', 'delayed'])) {
      if (jobs.some((mine) => mine.confirmFollower === job.data.confirmFollower))
        await job.remove();
    }
  });

  it(`forgets an address that did not confirm within ${RETENTION_DAYS.unconfirmedFollowers} days`, async () => {
    const id = await newIssue();
    const [old, recent, confirmed] = [address('old'), address('recent'), address('kept')];
    for (const email of [old, recent, confirmed]) {
      await follow(id, { email }, await newDevice()).expect(202);
    }
    await runConfirmJobs();
    const daysAgo = (days: number) => new Date(Date.now() - days * DAY_MS);
    const aged = (email: string, days: number, confirmedAt: Date | null = null) =>
      mainDb
        .update(issueFollower)
        .set({ createdAt: daysAgo(days), confirmedAt })
        .where(eq(issueFollower.email, email));
    await aged(old, RETENTION_DAYS.unconfirmedFollowers + 1);
    await aged(recent, RETENTION_DAYS.unconfirmedFollowers - 1);
    await aged(confirmed, RETENTION_DAYS.unconfirmedFollowers + 1, new Date());

    await deleteUnconfirmedFollowers(mainDb, daysAgo(RETENTION_DAYS.unconfirmedFollowers));
    const left = (await followersOf(id)).map((row) => row.email).sort();
    expect(left).toEqual([recent, confirmed].sort());
  });
});
