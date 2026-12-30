import type { INestApplication } from '@nestjs/common';
import {
  TenantDbProvider,
  createIssueFromReport,
  eq,
  mainSchema,
  municipalitySchema,
  newId,
  newRefCode,
  syncIssueIndex,
  type MainDb,
  type MunicipalityDb,
} from '@nit/db';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { MAIN_DB } from '../src/infra/database/database.module.js';
import { SEEDED, signIn, startApp } from './support/app.js';
import { dropMunicipality, onboardMunicipality } from './support/municipality.js';

const { issue } = municipalitySchema;
const { issueIndex } = mainSchema;

/** Which issues are in an area is asked when they are read: nothing is stored on an issue. */
describe('Issues by area (e2e)', () => {
  let app: INestApplication;
  let http: ReturnType<INestApplication['getHttpServer']>;
  let mainDb: MainDb;
  let town: Awaited<ReturnType<typeof onboardMunicipality>>;
  let townDb: MunicipalityDb;
  let manager: Record<string, string>;
  let district: string;
  let street: string;
  /** In the street and the district around it; in the district only; in neither. */
  let inStreet: string;
  let inDistrict: string;
  let outside: string;

  const square = (dLat: number, dLng: number, half: number) => {
    const lat = town.center.lat + dLat;
    const lng = town.center.lng + dLng;
    return {
      type: 'Polygon' as const,
      coordinates: [
        [
          [lng - half, lat - half],
          [lng + half, lat - half],
          [lng + half, lat + half],
          [lng - half, lat + half],
          [lng - half, lat - half],
        ],
      ],
    };
  };
  const addArea = async (name: string, boundary: object): Promise<string> =>
    (
      await request(http)
        .post('/v1/staff/areas')
        .set(manager)
        .send({ name: { en: name }, boundary })
    ).body.id;
  const addIssue = async (dLat: number, dLng: number): Promise<string> => {
    const { issueId } = await townDb.transaction((tx) =>
      createIssueFromReport(tx, {
        reportId: newId('report'),
        refCode: newRefCode(),
        status: 'reported',
        category: 'pothole',
        severity: 'medium',
        title: { en: 'Area test pothole' },
        description: null,
        location: { lat: town.center.lat + dLat, lng: town.center.lng + dLng },
        fieldRoleId: null,
        needsReview: false,
        reportedAt: new Date(),
        photos: [],
      }),
    );
    return issueId;
  };
  const ids = (response: { body: { items: { id: string }[] } }) =>
    response.body.items.map((item) => item.id).sort();
  const publicList = (query: Record<string, string>) =>
    request(http).get('/v1/issues').query(query);
  const publicIn = async (areaId: string) =>
    ids(await publicList({ municipalityId: town.id, areaId }).expect(200));
  const staffIn = async (areaId: string) =>
    ids(await request(http).get('/v1/staff/issues').query({ areaId }).set(manager).expect(200));
  const publicAreaOf = async (issueId: string) =>
    (await request(http).get(`/v1/issues/${issueId}`).expect(200)).body.areaId;
  const staffAreaOf = async (issueId: string) =>
    (await request(http).get(`/v1/staff/issues/${issueId}`).set(manager).expect(200)).body.areaId;

  beforeAll(async () => {
    app = await startApp();
    http = app.getHttpServer();
    mainDb = app.get(MAIN_DB);
    town = await onboardMunicipality(app, (await signIn(app, SEEDED.admin)).accessToken);
    townDb = await app.get(TenantDbProvider).forMunicipality(town.id);
    manager = { Authorization: `Bearer ${town.managerToken}` };

    district = await addArea('District', square(0, 0, 0.004));
    street = await addArea('Street', square(0, 0, 0.001));
    inStreet = await addIssue(0, 0);
    inDistrict = await addIssue(0.003, 0.003);
    outside = await addIssue(0.0045, 0.0045);
    await syncIssueIndex({ mainDb, tenantDb: townDb, municipalityId: town.id });
  });

  afterAll(async () => {
    if (town) {
      await mainDb.delete(issueIndex).where(eq(issueIndex.municipalityId, town.id));
      await dropMunicipality(app, town.id, town.slug);
    }
    await app.close();
  });

  it('shows anyone the areas of a municipality, to draw them and to name a feed', async () => {
    const areas = (await request(http).get(`/v1/municipalities/${town.id}/areas`).expect(200)).body
      .items as { id: string; name: object; boundary: { type: string } }[];
    expect(areas.map((area) => area.id)).toEqual([district, street]);
    expect(areas[1]).toMatchObject({ name: { en: 'Street' }, boundary: { type: 'MultiPolygon' } });
    expect(Object.keys(areas[0]!).sort()).toEqual(['boundary', 'id', 'name']);

    await request(http).get('/v1/municipalities/mun_nowhere/areas').expect(404);
  });

  it('lists the public issues inside an area, the feed of a neighbourhood', async () => {
    expect(await publicIn(district)).toEqual([inStreet, inDistrict].sort());
    expect(await publicIn(street)).toEqual([inStreet]);
    // The other filters still apply inside the area.
    const none = await publicList({
      municipalityId: town.id,
      areaId: district,
      category: 'graffiti',
    });
    expect(ids(none)).toEqual([]);

    // An area is a municipality's: without one the ID says nothing.
    const alone = await publicList({ areaId: district }).expect(400);
    expect(alone.body.error.details.fields[0]).toMatchObject({ path: 'areaId' });
    await publicList({ municipalityId: town.id, areaId: 'not-an-id' }).expect(400);
    await publicList({ municipalityId: town.id, areaId: newId('area') }).expect(404);
    await publicList({ municipalityId: 'mun_demo', areaId: district }).expect(404);
  });

  it('gives staff the same filter', async () => {
    expect(await staffIn(district)).toEqual([inStreet, inDistrict].sort());
    expect(await staffIn(street)).toEqual([inStreet]);
    expect(await staffIn(newId('area'))).toEqual([]);
  });

  it('names for an issue the smallest area that covers it', async () => {
    for (const areaOf of [publicAreaOf, staffAreaOf]) {
      expect(await areaOf(inStreet)).toBe(street);
      expect(await areaOf(inDistrict)).toBe(district);
      expect(await areaOf(outside)).toBeNull();
    }
    const listed = await request(http).get('/v1/staff/issues').set(manager).expect(200);
    const byId = new Map<string, string | null>(
      listed.body.items.map((item: { id: string; areaId: string | null }) => [
        item.id,
        item.areaId,
      ]),
    );
    expect([byId.get(inStreet), byId.get(inDistrict), byId.get(outside)]).toEqual([
      street,
      district,
      null,
    ]);
  });

  it('follows an outline that is redrawn or removed, without a write to any issue', async () => {
    const before = await townDb.select().from(issue).orderBy(issue.id);

    // The street moves to where the second issue is.
    await request(http)
      .patch(`/v1/staff/areas/${street}`)
      .set(manager)
      .send({ boundary: square(0.003, 0.003, 0.0005) })
      .expect(200);
    expect(await publicIn(street)).toEqual([inDistrict]);
    expect(await staffIn(street)).toEqual([inDistrict]);
    expect(await publicAreaOf(inDistrict)).toBe(street);
    expect(await publicAreaOf(inStreet)).toBe(district);

    await request(http).delete(`/v1/staff/areas/${street}`).set(manager).expect(200);
    expect(await staffAreaOf(inDistrict)).toBe(district);
    await publicList({ municipalityId: town.id, areaId: street }).expect(404);

    expect(await townDb.select().from(issue).orderBy(issue.id)).toEqual(before);
  });
});
