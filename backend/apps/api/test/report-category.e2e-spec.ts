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
  type MainDb,
  type MunicipalityDb,
} from '@nit/db';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { MAIN_DB } from '../src/infra/database/database.module.js';
import { SEEDED, removePhotos, signIn, startApp } from './support/app.js';

const { report } = mainSchema;
const { fieldRole, issue, outbox } = municipalitySchema;
const INSIDE = { lat: 33.98, lng: 35.63 };
const OUTSIDE = { lat: 33.5, lng: 35.5 };
const JPEG = Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10, 0x4a, 0x46, 0x49, 0x46]);
const POTHOLE = 'There is a deep pothole on our street';

describe('The category on the report form (e2e)', () => {
  let app: INestApplication;
  let http: ReturnType<INestApplication['getHttpServer']>;
  let mainDb: MainDb;
  let db: MunicipalityDb;
  const reports: string[] = [];
  const issues: string[] = [];
  const teams: string[] = [];

  beforeAll(async () => {
    app = await startApp();
    http = app.getHttpServer();
    mainDb = app.get(MAIN_DB);
    db = await app.get(TenantDbProvider).forMunicipality('mun_demo');
  });

  afterAll(async () => {
    if (reports.length > 0) {
      const rows = await mainDb.select().from(report).where(inArray(report.id, reports));
      await removePhotos(
        app,
        rows.flatMap((row) => row.photos.map((photo) => photo.path)),
      );
      await mainDb.delete(report).where(inArray(report.id, reports));
    }
    if (issues.length > 0) {
      await db.delete(outbox).where(inArray(outbox.aggregateId, issues));
      await db.delete(issue).where(inArray(issue.id, issues));
    }
    if (teams.length > 0) await db.delete(fieldRole).where(inArray(fieldRole.id, teams));
    await app.close();
  });

  const newDevice = async () =>
    (await request(http).post('/v1/devices').expect(201)).body.deviceId as string;

  describe('the suggestion', () => {
    const suggest = async (body: object, status = 200) =>
      request(http)
        .post('/v1/reports/category-suggestion')
        .set('X-Device-Id', await newDevice())
        .send({ locale: 'en', ...body })
        .expect(status);

    it('names the team that handles the category where the pin is', async () => {
      const response = await suggest({ description: POTHOLE, ...INSIDE });

      expect(response.body).toMatchObject({
        category: 'pothole',
        team: { name: { en: 'Roads and sidewalks' } },
      });
      // The name only: nothing a resident could use to reach the team's records.
      expect(Object.keys(response.body.team)).toEqual(['name']);
    });

    it('names no team without a place, outside every municipality, or with nothing to suggest', async () => {
      const noPlace = await suggest({ description: POTHOLE });
      const outside = await suggest({ description: POTHOLE, ...OUTSIDE });
      const nothing = await suggest({ description: 'good morning everyone', ...INSIDE });

      expect(noPlace.body).toMatchObject({ category: 'pothole', team: null });
      expect(outside.body).toMatchObject({ category: 'pothole', team: null });
      expect(nothing.body).toMatchObject({ category: null, team: null });
    });

    it('names no team when two handle the category, and ignores a team that is switched off', async () => {
      const second = newId('fieldRole');
      teams.push(second);
      await db.insert(fieldRole).values({
        id: second,
        nameEn: 'Road emergencies',
        descriptionEn: 'Urgent road repairs',
        categories: ['pothole'],
        active: false,
      } as typeof fieldRole.$inferInsert);

      const switchedOff = await suggest({ description: POTHOLE, ...INSIDE });
      expect(switchedOff.body.team).toMatchObject({ name: { en: 'Roads and sidewalks' } });

      await db.update(fieldRole).set({ active: true }).where(eq(fieldRole.id, second));
      const two = await suggest({ description: POTHOLE, ...INSIDE });
      expect(two.body).toMatchObject({ category: 'pothole', team: null });
    });

    it('refuses half a place', async () => {
      const response = await suggest({ description: POTHOLE, lat: INSIDE.lat }, 400);

      expect(response.body.error.code).toBe('VALIDATION_FAILED');
    });
  });

  describe('the report', () => {
    async function send(fields: Record<string, string>, status = 202) {
      const req = request(http)
        .post('/v1/reports')
        .set('X-Device-Id', await newDevice())
        .field('lat', String(INSIDE.lat))
        .field('lng', String(INSIDE.lng));
      for (const [name, value] of Object.entries(fields)) req.field(name, value);
      return req.attach('photos', JPEG, 'photo.jpg').expect(status);
    }
    const stored = async (reportId: string) => {
      reports.push(reportId);
      return (await mainDb.select().from(report).where(eq(report.id, reportId)))[0];
    };

    it('keeps the category the resident confirmed', async () => {
      const chosen = await send({ category: 'streetlight' });
      const none = await send({});
      const blank = await send({ category: '' });

      expect(await stored(chosen.body.reportId)).toMatchObject({ category: 'streetlight' });
      expect(await stored(none.body.reportId)).toMatchObject({ category: null });
      expect(await stored(blank.body.reportId)).toMatchObject({ category: null });
    });

    it('refuses a category that does not exist', async () => {
      const response = await send({ category: 'aliens' }, 400);

      expect(response.body.error.code).toBe('VALIDATION_FAILED');
      expect(response.body.error.details.fields[0]).toMatchObject({ path: 'category' });
    });

    it("shows staff what the resident chose, next to the AI's category", async () => {
      const manager = {
        Authorization: `Bearer ${(await signIn(app, SEEDED.manager)).accessToken}`,
      };
      const make = (residentCategory: 'streetlight' | null) =>
        db.transaction((tx) =>
          createIssueFromReport(tx, {
            reportId: newId('report'),
            refCode: newRefCode(),
            status: 'reported',
            category: 'pothole',
            severity: 'medium',
            title: { en: 'Pothole' },
            description: null,
            location: INSIDE,
            fieldRoleId: null,
            needsReview: false,
            residentCategory,
            reportedAt: new Date(),
            photos: [],
          }),
        );
      const [chosen, none] = [await make('streetlight'), await make(null)];
      issues.push(chosen.issueId, none.issueId);
      const detail = async (id: string) =>
        (await request(http).get(`/v1/staff/issues/${id}`).set(manager).expect(200)).body;

      expect(await detail(chosen.issueId)).toMatchObject({
        category: 'pothole',
        residentCategory: 'streetlight',
      });
      expect(await detail(none.issueId)).toMatchObject({ residentCategory: null });
    });
  });
});
