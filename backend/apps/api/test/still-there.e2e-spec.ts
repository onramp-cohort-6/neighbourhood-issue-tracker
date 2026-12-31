import type { INestApplication } from '@nestjs/common';
import {
  TenantDbProvider,
  createIssueFromReport,
  eq,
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
import { DAY_MS, type IssueStatus } from '@nit/shared';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
// The worker's own processor, run in-process: this test plays the worker's part.
import { MunicipalitiesRepository } from '../../worker/src/municipalities/municipalities.repository.js';
import { NotificationsProcessor } from '../../worker/src/processors/notifications.processor.js';
import { ENV, type Env } from '../src/config/env.js';
import { MAIN_DB } from '../src/infra/database/database.module.js';
import { SEEDED, signIn, startApp } from './support/app.js';

const { issueFollower, issueIndex } = mainSchema;
const { issue, outbox } = municipalitySchema;
const MUNICIPALITY = 'mun_demo';

class RecordingMailer extends Mailer {
  sent: MailMessage[] = [];
  async send(message: MailMessage): Promise<void> {
    this.sent.push(message);
  }
}

describe('"Is it still there?" (e2e)', () => {
  let app: INestApplication;
  let http: ReturnType<INestApplication['getHttpServer']>;
  let mainDb: MainDb;
  let db: MunicipalityDb;
  let manager: { Authorization: string };
  const issues: string[] = [];

  beforeAll(async () => {
    app = await startApp();
    http = app.getHttpServer();
    mainDb = app.get(MAIN_DB);
    db = await app.get(TenantDbProvider).forMunicipality(MUNICIPALITY);
    manager = { Authorization: `Bearer ${(await signIn(app, SEEDED.manager)).accessToken}` };
  });

  afterAll(async () => {
    await mainDb.delete(issueFollower).where(inArray(issueFollower.issueId, issues));
    await db.delete(outbox).where(inArray(outbox.aggregateId, issues));
    await db.delete(issue).where(inArray(issue.id, issues));
    await mainDb.delete(issueIndex).where(inArray(issueIndex.issueId, issues));
    await app.close();
  });

  /** An issue reported `daysOld` days ago. */
  async function newIssue(daysOld: number, status: IssueStatus = 'reported'): Promise<string> {
    const { issueId } = await db.transaction((tx) =>
      createIssueFromReport(tx, {
        reportId: newId('report'),
        refCode: newRefCode(),
        status,
        category: 'streetlight',
        severity: 'low',
        title: { en: 'Old broken light' },
        description: null,
        location: { lat: 33.962 + Math.random() * 0.035, lng: 35.602 + Math.random() * 0.055 },
        fieldRoleId: null,
        needsReview: false,
        reportedAt: new Date(Date.now() - daysOld * DAY_MS),
        photos: [],
      }),
    );
    issues.push(issueId);
    await syncIssueIndex({ mainDb, tenantDb: db, municipalityId: MUNICIPALITY });
    return issueId;
  }

  const newDevice = async () =>
    (await request(http).post('/v1/devices').expect(201)).body.deviceId as string;
  const answer = (issueId: string, device: string, body: object) =>
    request(http).post(`/v1/issues/${issueId}/still-there`).set('X-Device-Id', device).send(body);
  const publicDetail = async (issueId: string) =>
    (await request(http).get(`/v1/issues/${issueId}`).expect(200)).body;
  const staffDetail = async (issueId: string) =>
    (await request(http).get(`/v1/staff/issues/${issueId}`).set(manager).expect(200)).body;

  it('counts a yes once per device, and the issue is no longer due', async () => {
    const [old, fresh] = [await newIssue(20), await newIssue(2)];
    expect((await publicDetail(fresh)).stillThere).toEqual({
      due: false,
      yes: 0,
      no: 0,
      lastAnswerAt: null,
    });
    expect((await publicDetail(old)).stillThere.due).toBe(true);

    const device = await newDevice();
    const first = await answer(old, device, { answer: 'yes' }).expect(200);
    expect(first.body).toMatchObject({
      issueId: old,
      counted: true,
      stillThere: { due: false, yes: 1, no: 0 },
    });
    expect(Date.parse(first.body.stillThere.lastAnswerAt)).toBeGreaterThan(Date.now() - 60_000);

    // The same device again within seven days, whatever it says: accepted, nothing changes.
    const again = await answer(old, device, { answer: 'no' }).expect(200);
    expect(again.body).toEqual({ ...first.body, counted: false });
    expect((await publicDetail(old)).stillThere).toEqual(first.body.stillThere);
    const staff = await staffDetail(old);
    expect(staff.stillThere).toEqual(first.body.stillThere);
    // A yes is not a change staff have to look at.
    expect(staff).toMatchObject({ needsReview: false, version: 1 });
  });

  it('flags the issue for staff at the third no, with an entry in its history', async () => {
    const id = await newIssue(20);
    for (const expected of [1, 2]) {
      const counted = await answer(id, await newDevice(), { answer: 'no' }).expect(200);
      expect(counted.body.stillThere).toMatchObject({ due: true, yes: 0, no: expected });
    }
    expect(await staffDetail(id)).toMatchObject({ needsReview: false, history: [{}] });

    await answer(id, await newDevice(), { answer: 'no' }).expect(200);
    const flagged = await staffDetail(id);
    expect(flagged).toMatchObject({ needsReview: true, version: 2, stillThere: { no: 3 } });
    expect(flagged.history[0]).toMatchObject({
      type: 'note',
      actorType: 'system',
      reason: 'RESIDENTS_SAY_GONE',
    });
    // The public sees the counts, never the flag; a fourth no adds no second entry.
    expect(await publicDetail(id)).not.toHaveProperty('needsReview');
    await answer(id, await newDevice(), { answer: 'no' }).expect(200);
    expect((await staffDetail(id)).history).toHaveLength(2);

    // Staff look and move the issue: the answers start again from zero.
    await request(http)
      .post(`/v1/staff/issues/${id}/status`)
      .set(manager)
      .send({ to: 'acknowledged', version: 2 })
      .expect(200);
    expect((await publicDetail(id)).stillThere).toMatchObject({ due: true, yes: 0, no: 0 });
  });

  it('refuses an answer for a closed or unknown issue, without a device, or that is not yes or no', async () => {
    const device = await newDevice();
    const closed = await answer(await newIssue(20, 'resolved'), device, { answer: 'no' });
    expect(closed.status).toBe(422);
    expect(closed.body.error).toMatchObject({
      code: 'INVALID_TRANSITION',
      details: { reason: 'ISSUE_CLOSED' },
    });
    for (const gone of [newId('issue'), await newIssue(20, 'rejected')]) {
      const refused = await answer(gone, device, { answer: 'yes' }).expect(404);
      expect(refused.body.error.code).toBe('NOT_FOUND');
    }
    const open = await newIssue(20);
    await request(http).post(`/v1/issues/${open}/still-there`).send({ answer: 'yes' }).expect(401);
    const bad = await answer(open, device, { answer: 'maybe' }).expect(400);
    expect(bad.body.error.details.fields).toMatchObject([
      { path: 'answer', code: 'INVALID_VALUE' },
    ]);
    // A refused answer does not use up the device's one answer.
    expect((await answer(open, device, { answer: 'yes' }).expect(200)).body.counted).toBe(true);
  });

  it('emails the followers of a due issue once in fourteen days, and nobody else', async () => {
    const [due, fresh, confirmed] = [await newIssue(20), await newIssue(2), await newIssue(20)];
    await answer(confirmed, await newDevice(), { answer: 'yes' }).expect(200);
    const stamp = Date.now().toString(36);
    for (const [index, issueId] of [due, fresh, confirmed].entries()) {
      await request(http)
        .post(`/v1/issues/${issueId}/followers`)
        .set('X-Device-Id', await newDevice())
        .send({ email: `still-${index}-${stamp}@followers.test`, locale: 'fr' })
        .expect(202);
    }
    const tenants = app.get(TenantDbProvider);
    const mailer = new RecordingMailer();
    const settings = {
      PUBLIC_ISSUE_URL: 'https://app.test/resident?issue={issueId}',
      UNSUBSCRIBE_URL: 'https://app.test/unsubscribe?token={token}',
      MEDIA_URL_SECRET: app.get<Env>(ENV).MEDIA_URL_SECRET,
      STILL_THERE_AFTER_DAYS: 14,
    };
    const active = new MunicipalitiesRepository(mainDb, tenants);
    const worker = new NotificationsProcessor(mainDb, tenants, mailer, settings, active);
    const mine = () => mailer.sent.filter((mail) => mail.to.endsWith(`${stamp}@followers.test`));

    expect(await worker.handle({ sweep: true })).toMatchObject({ notSent: 0 });
    expect(mine().map((mail) => mail.to)).toEqual([`still-0-${stamp}@followers.test`]);
    expect(mine()[0]?.subject).toContain('est-il toujours');
    expect(mine()[0]?.text).toContain(`https://app.test/resident?issue=${due}`);
    expect(mine()[0]?.text).toContain('https://app.test/unsubscribe?token=');

    // The next week: asked eight days ago, so not again. After fourteen days, once more.
    const askedAgo = (days: number) =>
      db
        .update(issue)
        .set({ stillThereAskedAt: new Date(Date.now() - days * DAY_MS) })
        .where(eq(issue.id, due));
    await askedAgo(8);
    await worker.handle({ sweep: true });
    expect(mine()).toHaveLength(1);
    await askedAgo(15);
    await worker.handle({ sweep: true });
    expect(mine()).toHaveLength(2);
    // The sweep of two Mondays later may start a moment earlier in its minute than the one
    // that asked: fourteen days less a minute is still "two weeks ago", not a week to wait.
    await askedAgo(14 - 1 / 1440);
    await worker.handle({ sweep: true });
    expect(mine()).toHaveLength(3);

    // The stored hash was made with a secret that has been replaced since: the link of the
    // email just sent must work all the same.
    const follows = () => mainDb.select().from(issueFollower).where(eq(issueFollower.issueId, due));
    await mainDb
      .update(issueFollower)
      .set({ tokenHash: `made-with-the-old-secret-${stamp}` })
      .where(eq(issueFollower.issueId, due));
    await askedAgo(15);
    await worker.handle({ sweep: true });
    const token = /unsubscribe\?token=(\S+)/.exec(mine()[3]!.text)![1]!;
    await request(http).post('/v1/followers/unsubscribe').send({ token }).expect(200);
    expect(await follows()).toHaveLength(0);
  });

  it('asks staff to look again when residents keep saying it is gone after staff looked', async () => {
    const id = await newIssue(20);
    const no = async () => answer(id, await newDevice(), { answer: 'no' }).expect(200);
    for (let n = 0; n < 3; n += 1) await no();
    expect((await staffDetail(id)).needsReview).toBe(true);
    // Staff looked, kept the issue as it is and cleared the flag.
    await db.update(issue).set({ needsReview: false }).where(eq(issue.id, id));
    await no();
    await no();
    expect((await staffDetail(id)).needsReview).toBe(false);
    await no();
    const again = await staffDetail(id);
    expect(again).toMatchObject({ needsReview: true, stillThere: { no: 6 } });
    const notes = (again.history as { reason?: string }[]).filter(
      (entry) => entry.reason === 'RESIDENTS_SAY_GONE',
    );
    expect(notes).toHaveLength(2);
  });
});
