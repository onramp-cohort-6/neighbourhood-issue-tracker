import type { INestApplication } from '@nestjs/common';
import {
  adoptUnassignedReports,
  boundaryFromGeoJson,
  checkBoundaryFor,
  geoPoint,
  inArray,
  mainSchema,
  newId,
  newRefCode,
  storeBoundary,
  type MainDb,
  type MainDbHandle,
} from '@nit/db';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { MAIN_DB_HANDLE } from '../src/infra/database/database.module.js';
import { SEEDED, signIn, startApp } from './support/app.js';
import { dropMunicipality, onboardMunicipality } from './support/municipality.js';

const { report } = mainSchema;

/**
 * What the `db:boundary` command does with a boundary file, without the command line:
 * check the outline for a municipality, store it, and see reports routed by it.
 */
describe('Importing the outline of a municipality (e2e)', () => {
  let app: INestApplication;
  let http: ReturnType<INestApplication['getHttpServer']>;
  let mainDb: MainDb;
  let town: Awaited<ReturnType<typeof onboardMunicipality>>;
  /** 0.02 degrees east of the centre: outside the town's first outline, inside the wider one. */
  let east: { lat: number; lng: number };
  let waiting: string;
  /** At the same place, and already with a municipality: it is not waiting. */
  let routed: string;

  /** A square of `half` degrees around the town's centre, as a file would hold it. */
  const squareFile = (half: number) => {
    const { lat, lng } = town.center;
    return {
      type: 'FeatureCollection',
      features: [
        {
          type: 'Feature',
          properties: { NAME_EN: 'Test town' },
          geometry: {
            type: 'Polygon',
            coordinates: [
              [
                [lng - half, lat - half, 0],
                [lng + half, lat - half, 0],
                [lng + half, lat + half, 0],
                [lng - half, lat + half, 0],
                [lng - half, lat - half, 0],
              ],
            ],
          },
        },
      ],
    };
  };

  beforeAll(async () => {
    app = await startApp();
    http = app.getHttpServer();
    mainDb = app.get<MainDbHandle>(MAIN_DB_HANDLE).db;
    const adminToken = (await signIn(app, SEEDED.admin)).accessToken;
    // Active, with an outline that ends 0.005 degrees from its centre.
    town = await onboardMunicipality(app, adminToken);
    east = { lat: town.center.lat, lng: town.center.lng + 0.02 };

    waiting = newId('report');
    routed = newId('report');
    const reportAt = (id: string) => ({
      id,
      refCode: newRefCode(),
      deviceKey: `test-${id}`,
      location: geoPoint(east),
      description: null,
      locale: 'en',
      photos: [{ path: `test/${id}.jpg`, contentType: 'image/jpeg' as const, bytes: 1 }],
    });
    await mainDb.insert(report).values([
      { ...reportAt(waiting), municipalityId: null, status: 'unassigned' as const },
      { ...reportAt(routed), municipalityId: town.id, status: 'routed' as const },
    ]);
  });

  afterAll(async () => {
    await mainDb.delete(report).where(inArray(report.id, [waiting, routed]));
    await dropMunicipality(app, town.id, town.slug);
    await app.close();
  });

  it('says what an outline would do before anything is written', async () => {
    const { boundary } = boundaryFromGeoJson(squareFile(0.03));

    const check = await checkBoundaryFor(mainDb, town.slug, boundary);

    expect(check).toMatchObject({
      municipality: { id: town.id, slug: town.slug, status: 'active', hasBoundary: true },
      valid: true,
      waitingReports: 1,
    });
    // 0.06 degrees a side, between 10 and 15 degrees north: about 6.6 km by 6.5 km.
    expect(check?.areaKm2).toBeGreaterThan(40);
    expect(check?.areaKm2).toBeLessThan(46);
    // The municipality is found by its ID too.
    expect((await checkBoundaryFor(mainDb, town.id, boundary))?.municipality.id).toBe(town.id);

    // Nothing was stored: the place east of the town is still nobody's.
    const resolved = await request(http).get('/v1/geo/resolve').query(east).expect(200);
    expect(resolved.body.municipality).toBeNull();
  });

  it('knows no municipality by a name that is not on the platform', async () => {
    const { boundary } = boundaryFromGeoJson(squareFile(0.03));

    expect(await checkBoundaryFor(mainDb, 'no-such-town', boundary)).toBeNull();
  });

  it('says that an outline which crosses itself is not valid', async () => {
    const { lat, lng } = town.center;
    // A bow tie: the second and third corners are swapped.
    const { boundary } = boundaryFromGeoJson({
      type: 'Polygon',
      coordinates: [
        [
          [lng - 0.01, lat - 0.01],
          [lng + 0.01, lat + 0.01],
          [lng + 0.01, lat - 0.01],
          [lng - 0.01, lat + 0.01],
          [lng - 0.01, lat - 0.01],
        ],
      ],
    });

    expect(await checkBoundaryFor(mainDb, town.slug, boundary)).toMatchObject({
      valid: false,
      areaKm2: 0,
      waitingReports: 0,
    });
  });

  it('stores the outline, and the place is then routed to the municipality', async () => {
    const { boundary } = boundaryFromGeoJson(squareFile(0.03));

    await storeBoundary(mainDb, town.id, boundary);

    const resolved = await request(http).get('/v1/geo/resolve').query(east).expect(200);
    expect(resolved.body.municipality).toMatchObject({ id: town.id });
    // And the report that waited there is handed over by the worker's next sweep.
    expect(await adoptUnassignedReports(mainDb)).toContainEqual({
      id: waiting,
      municipalityId: town.id,
    });
  });
});
