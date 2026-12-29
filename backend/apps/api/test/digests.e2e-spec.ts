import type { INestApplication } from '@nestjs/common';
import { TenantDbProvider, eq, municipalitySchema, type MainDb } from '@nit/db';
import { Mailer, type MailMessage } from '@nit/mail';
import { digestPeriod, digestSchema, type CivicAI } from '@nit/shared';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
// The worker's own processor, run in-process: this test plays the worker's part.
import { FakeCivicAI } from '../../worker/src/ai/fake-civic-ai.js';
import { MunicipalitiesRepository } from '../../worker/src/municipalities/municipalities.repository.js';
import { DigestProcessor } from '../../worker/src/processors/digest.processor.js';
import { MAIN_DB } from '../src/infra/database/database.module.js';
import { SEEDED, signIn, startApp } from './support/app.js';

const { digest } = municipalitySchema;
const MUNICIPALITY = 'mun_demo';
// A week nobody else writes: the one a run on this far-away Monday covers.
const NOW = new Date('2031-03-10T06:00:00Z');
const WEEK = digestPeriod(NOW).from;

class RecordingMailer extends Mailer {
  sent: MailMessage[] = [];
  async send(message: MailMessage): Promise<void> {
    this.sent.push(message);
  }
}

describe('The weekly digest (e2e)', () => {
  let app: INestApplication;
  let http: ReturnType<INestApplication['getHttpServer']>;
  let tenants: TenantDbProvider;
  const mailer = new RecordingMailer();
  const bearer = async (email: string) => ({
    Authorization: `Bearer ${(await signIn(app, email)).accessToken}`,
  });
  const worker = (ai: Partial<CivicAI>) => {
    const mainDb = app.get<MainDb>(MAIN_DB);
    const active = new MunicipalitiesRepository(mainDb, tenants);
    return new DigestProcessor(mainDb, tenants, active, ai as CivicAI, mailer);
  };
  const removeWeek = async () => {
    const db = await tenants.forMunicipality(MUNICIPALITY);
    await db.delete(digest).where(eq(digest.weekStart, WEEK));
  };

  beforeAll(async () => {
    app = await startApp();
    http = app.getHttpServer();
    tenants = app.get(TenantDbProvider);
    await removeWeek();
  });

  afterAll(async () => {
    await removeWeek();
    await app.close();
  });

  it('stores the week with its own summary when the AI fails, and emails the managers once', async () => {
    const failing = { summarizeDigest: () => Promise.reject(new Error('AI is down')) };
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
    expect(latest.summary.en).toContain('0 new issues were reported');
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
});
