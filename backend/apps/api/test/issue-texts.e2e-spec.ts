import type { INestApplication } from '@nestjs/common';
import { getQueueToken } from '@nestjs/bullmq';
import {
  TenantDbProvider,
  asc,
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
import { QUEUES, type Translator } from '@nit/shared';
import type { Queue } from 'bullmq';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
// The worker's own service, run in-process: this test plays the worker's part.
import { TranslationService } from '../../worker/src/translation/translation.service.js';
import { MAIN_DB } from '../src/infra/database/database.module.js';
import { SEEDED, signIn, startApp } from './support/app.js';

const { auditLog, fieldRole, issue, issueEvent, outbox } = municipalitySchema;
const { issueIndex } = mainSchema;
const MUNICIPALITY = 'mun_demo';

/** A model that marks what it wrote, so a test can tell its text from a person's. */
const translator: Translator = {
  translate: async ({ text, to }) =>
    Object.fromEntries(to.map((locale) => [locale, `${locale}: ${text}`])),
};

describe('Texts in several languages, corrected by staff (e2e)', () => {
  let app: INestApplication;
  let http: ReturnType<INestApplication['getHttpServer']>;
  let mainDb: MainDb;
  let db: MunicipalityDb;
  const translation = new TranslationService(translator);
  const tokens: Record<string, string> = {};
  const issues: string[] = [];
  const teams: string[] = [];

  beforeAll(async () => {
    app = await startApp();
    http = app.getHttpServer();
    mainDb = app.get(MAIN_DB);
    db = await app.get(TenantDbProvider).forMunicipality(MUNICIPALITY);
    for (const who of ['manager', 'viewer', 'roads', 'lighting'] as const) {
      tokens[who] = (await signIn(app, SEEDED[who])).accessToken;
    }
  });

  afterAll(async () => {
    await db.delete(auditLog).where(inArray(auditLog.targetId, [...issues, ...teams]));
    await db.delete(outbox).where(inArray(outbox.aggregateId, issues));
    await db.delete(issue).where(inArray(issue.id, issues));
    await mainDb.delete(issueIndex).where(inArray(issueIndex.issueId, issues));
    if (teams.length > 0) await db.delete(fieldRole).where(inArray(fieldRole.id, teams));
    await app.close();
  });

  const as = (who: string) => ({ Authorization: `Bearer ${tokens[who]}` });
  const sorted = (values: string[]) => [...values].sort();

  describe('a team', () => {
    async function newTeam(name: object, description: object = { en: 'What it covers' }) {
      const created = await request(http)
        .post('/v1/staff/field-roles')
        .set(as('manager'))
        .send({ name, description })
        .expect(201);
      teams.push(created.body.id);
      return created.body.id as string;
    }
    const edit = (id: string, body: object) =>
      request(http).patch(`/v1/staff/field-roles/${id}`).set(as('manager')).send(body);
    const listed = async (id: string) =>
      (
        await request(http).get('/v1/staff/field-roles').set(as('manager')).expect(200)
      ).body.items.find((item: { id: string }) => item.id === id);

    it('keeps the languages a person wrote when one of them is edited', async () => {
      const id = await newTeam({ en: 'Parks', ar: 'الحدائق' }, { en: 'Trees', fr: 'Arbres' });

      const edited = await edit(id, { name: { en: 'Parks and trees' } }).expect(200);

      expect(edited.body.name).toEqual({ en: 'Parks and trees', ar: 'الحدائق' });
      expect(edited.body.description).toEqual({ en: 'Trees', fr: 'Arbres' });
      expect(edited.body.machineTranslated).toEqual({ name: [], description: [] });
    });

    it('says which languages the model wrote, and has them written again after an edit', async () => {
      const id = await newTeam({ en: 'Lighting crew' });
      expect(await translation.translateFieldRole(db, id)).toBe(true);

      const before = await listed(id);
      expect(before.name).toEqual({
        en: 'Lighting crew',
        ar: 'ar: Lighting crew',
        fr: 'fr: Lighting crew',
      });
      expect(sorted(before.machineTranslated.name)).toEqual(['ar', 'fr']);

      // The model's Arabic and French said what the old name said: they go.
      const renamed = await edit(id, { name: { en: 'Street lights' } }).expect(200);
      expect(renamed.body.name).toEqual({ en: 'Street lights' });
      expect(renamed.body.machineTranslated.name).toEqual([]);

      // A person writes the Arabic; the model then only writes the French.
      await edit(id, { name: { ar: 'إنارة الشوارع' } }).expect(200);
      expect(await translation.translateFieldRole(db, id)).toBe(true);
      const after = await listed(id);
      expect(after.name).toMatchObject({ en: 'Street lights', ar: 'إنارة الشوارع' });
      // From one of the two a person wrote (Arabic comes first in the fallback order).
      expect(['fr: Street lights', 'fr: إنارة الشوارع']).toContain(after.name.fr);
      expect(after.machineTranslated.name).toEqual(['fr']);
    });
  });

  describe('an issue', () => {
    /** As the pipeline leaves it: the AI wrote the title, the resident wrote in Arabic. */
    async function newIssue(): Promise<string> {
      const { issueId } = await db.transaction((tx) =>
        createIssueFromReport(tx, {
          reportId: newId('report'),
          refCode: newRefCode(),
          status: 'reported',
          category: 'pothole',
          severity: 'medium',
          title: { en: 'Pothole', ar: 'حفرة', fr: 'Nid-de-poule' },
          titleMachineTranslated: ['en', 'ar', 'fr'],
          description: { ar: 'في حفرة كبيرة', en: 'There is a big hole' },
          descriptionMachineTranslated: ['en'],
          location: { lat: 33.98, lng: 35.63 },
          fieldRoleId: null,
          needsReview: false,
          reportedAt: new Date(),
          photos: [],
        }),
      );
      issues.push(issueId);
      return issueId;
    }
    const detail = async (id: string, who = 'manager') =>
      (await request(http).get(`/v1/staff/issues/${id}`).set(as(who)).expect(200)).body;
    const edit = (id: string, body: object, who = 'manager') =>
      request(http).patch(`/v1/staff/issues/${id}/texts`).set(as(who)).send(body);

    it('says which languages of the title and the description the model wrote', async () => {
      const id = await newIssue();

      const { machineTranslated } = await detail(id);

      expect(sorted(machineTranslated.title)).toEqual(['ar', 'en', 'fr']);
      expect(machineTranslated.description).toEqual(['en']);
    });

    it('corrects one language of the title, and the model writes the others again from it', async () => {
      const id = await newIssue();

      const edited = await edit(id, { title: { en: ' Broken manhole cover ' }, version: 1 }).expect(
        200,
      );

      expect(edited.body).toMatchObject({
        title: { en: 'Broken manhole cover' },
        description: { ar: 'في حفرة كبيرة', en: 'There is a big hole' },
        machineTranslated: { title: [], description: ['en'] },
        version: 2,
      });
      expect(Object.keys(edited.body.title)).toEqual(['en']);
      expect(edited.body.history[0]).toMatchObject({
        type: 'edited',
        actorType: 'staff',
        edited: { title: ['en'], description: [] },
      });
      // The worker is asked to fill the languages now missing.
      const jobs = app.get<Queue>(getQueueToken(QUEUES.translation));
      const queued = await jobs.getJobs(['waiting', 'delayed', 'active', 'completed']);
      expect(queued.some((job) => job.data.id === id && job.data.target === 'issue')).toBe(true);

      expect(await translation.translateIssue(db, id)).toBe(true);
      const filled = await detail(id);
      expect(filled.title).toEqual({
        en: 'Broken manhole cover',
        ar: 'ar: Broken manhole cover',
        fr: 'fr: Broken manhole cover',
      });
      expect(sorted(filled.machineTranslated.title)).toEqual(['ar', 'fr']);
      // Nothing is left to write, and the person's language is never written over.
      expect(await translation.translateIssue(db, id)).toBe(false);
      expect((await detail(id)).title.en).toBe('Broken manhole cover');
    });

    it("corrects a translation of the resident's words and leaves the words as written", async () => {
      const id = await newIssue();

      const edited = await edit(id, {
        description: { en: 'There is a large pothole' },
        version: 1,
      }).expect(200);

      expect(edited.body.description).toEqual({
        ar: 'في حفرة كبيرة',
        en: 'There is a large pothole',
      });
      expect(edited.body.machineTranslated.description).toEqual([]);
      // The title was not sent: it stays, with its mark.
      expect(sorted(edited.body.machineTranslated.title)).toEqual(['ar', 'en', 'fr']);
      expect(edited.body.history[0].edited).toEqual({ title: [], description: ['en'] });
    });

    it('keeps what the text said before, in the history and the audit log', async () => {
      const id = await newIssue();
      await edit(id, { title: { en: 'Sinkhole', fr: 'Affaissement' }, version: 1 }).expect(200);

      const events = await db
        .select()
        .from(issueEvent)
        .where(eq(issueEvent.issueId, id))
        .orderBy(asc(issueEvent.id));
      expect(events.at(-1)).toMatchObject({ type: 'edited', actorType: 'staff' });
      expect(events.at(-1)?.data).toEqual({
        edited: { title: ['en', 'fr'], description: [] },
        previous: { title: { en: 'Pothole', fr: 'Nid-de-poule' } },
      });
      const audit = await db.select().from(auditLog).where(eq(auditLog.targetId, id));
      expect(audit.map((entry) => entry.action)).toEqual(['issue.edited']);
    });

    it('shows residents the corrected title', async () => {
      const id = await newIssue();
      await edit(id, { title: { en: 'Open manhole' }, version: 1 }).expect(200);
      await syncIssueIndex({ mainDb, tenantDb: db, municipalityId: MUNICIPALITY });

      const page = await request(http).get(`/v1/issues/${id}`).expect(200);

      expect(page.body.title).toEqual({ en: 'Open manhole' });
    });

    it('refuses an empty edit, a stale version, a viewer and an officer of another team', async () => {
      const id = await newIssue();

      const empty = await edit(id, { version: 1 }).expect(400);
      expect(empty.body.error.code).toBe('VALIDATION_FAILED');
      await edit(id, { title: {}, version: 1 }).expect(400);
      await edit(id, { title: { en: '   ' }, version: 1 }).expect(400);

      const stale = await edit(id, { title: { en: 'Later' }, version: 7 }).expect(409);
      expect(stale.body.error.code).toBe('VERSION_CONFLICT');
      const refused = await edit(id, { title: { en: 'Mine' }, version: 1 }, 'viewer').expect(403);
      expect(refused.body.error.code).toBe('FORBIDDEN');
      // Not routed to the lighting team: its officer cannot see it, so cannot change it.
      await edit(id, { title: { en: 'Mine' }, version: 1 }, 'lighting').expect(404);

      expect(await detail(id)).toMatchObject({ title: { en: 'Pothole' }, version: 1 });
    });
  });
});
