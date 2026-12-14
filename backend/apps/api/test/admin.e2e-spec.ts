import type { INestApplication } from '@nestjs/common';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { SEEDED, signIn, startApp } from './support/app.js';
import {
  dropMunicipality,
  onboardMunicipality,
  squareAround,
  uniqueSlug,
} from './support/municipality.js';

describe('Municipality onboarding by the platform admin (e2e)', () => {
  let app: INestApplication;
  let http: ReturnType<INestApplication['getHttpServer']>;
  let admin: Record<string, string>;
  let adminToken: string;
  const made: { id: string; slug: string }[] = [];

  beforeAll(async () => {
    app = await startApp();
    http = app.getHttpServer();
    adminToken = (await signIn(app, SEEDED.admin)).accessToken;
    admin = { Authorization: `Bearer ${adminToken}` };
  });

  afterAll(async () => {
    for (const { id, slug } of made) await dropMunicipality(app, id, slug);
    await app.close();
  });

  it('onboards a municipality from creation to receiving reports', async () => {
    const town = await onboardMunicipality(app, adminToken, { activate: false });
    made.push(town);

    const listed = await request(http).get('/v1/admin/municipalities').set(admin).expect(200);
    expect(listed.body.items).toContainEqual(
      expect.objectContaining({
        id: town.id,
        status: 'onboarding',
        hasBoundary: true,
        staffCount: 1,
      }),
    );
    // Not public yet: no routing to it.
    const before = await request(http).get('/v1/geo/resolve').query(town.center).expect(200);
    expect(before.body.municipality).toBeNull();

    // Its manager can already prepare the team.
    const manager = { Authorization: `Bearer ${town.managerToken}` };
    await request(http)
      .post('/v1/staff/field-roles')
      .set(manager)
      .send({ name: { en: 'Roads' }, description: { en: 'Potholes' }, categories: ['pothole'] })
      .expect(201);

    await request(http)
      .patch(`/v1/admin/municipalities/${town.id}`)
      .set(admin)
      .send({ status: 'active' })
      .expect(200);
    const after = await request(http).get('/v1/geo/resolve').query(town.center).expect(200);
    expect(after.body.municipality).toMatchObject({ id: town.id });
    const publicList = await request(http).get('/v1/municipalities').expect(200);
    expect(publicList.body.items.map((m: { id: string }) => m.id)).toContain(town.id);

    // Suspended: staff are locked out, residents no longer routed there.
    await request(http)
      .patch(`/v1/admin/municipalities/${town.id}`)
      .set(admin)
      .send({ status: 'suspended' })
      .expect(200);
    await request(http).get('/v1/staff/field-roles').set(manager).expect(404);
    const suspended = await request(http).get('/v1/geo/resolve').query(town.center).expect(200);
    expect(suspended.body.municipality).toBeNull();
  });

  it('refuses a taken slug, a crossed boundary and activation without a boundary', async () => {
    const slug = uniqueSlug('e2e');
    const created = await request(http)
      .post('/v1/admin/municipalities')
      .set(admin)
      .send({ slug, name: { ar: 'بلدية' } })
      .expect(201);
    made.push({ id: created.body.id, slug });
    expect(created.body).toMatchObject({
      id: `mun_${slug}`,
      status: 'onboarding',
      hasBoundary: false,
    });

    const taken = await request(http)
      .post('/v1/admin/municipalities')
      .set(admin)
      .send({ slug, name: { en: 'Again' } })
      .expect(400);
    expect(taken.body.error.details.fields[0]).toMatchObject({
      path: 'slug',
      code: 'ALREADY_EXISTS',
    });

    const noBoundary = await request(http)
      .patch(`/v1/admin/municipalities/${created.body.id}`)
      .set(admin)
      .send({ status: 'active' })
      .expect(400);
    expect(noBoundary.body.error.details.fields[0]).toMatchObject({
      path: 'boundary',
      code: 'REQUIRED',
    });

    const bowTie = {
      type: 'Polygon',
      coordinates: [
        [
          [20, 20],
          [20.01, 20.01],
          [20.01, 20],
          [20, 20.01],
          [20, 20],
        ],
      ],
    };
    const crossed = await request(http)
      .patch(`/v1/admin/municipalities/${created.body.id}`)
      .set(admin)
      .send({ boundary: bowTie })
      .expect(400);
    expect(crossed.body.error.details.fields[0]).toMatchObject({
      path: 'boundary',
      code: 'INVALID',
    });

    const open = await request(http)
      .patch(`/v1/admin/municipalities/${created.body.id}`)
      .set(admin)
      .send({
        boundary: {
          type: 'Polygon',
          coordinates: [
            [
              [20, 20],
              [20.01, 20],
              [20.01, 20.01],
              [20, 20.01],
            ],
          ],
        },
      })
      .expect(400);
    expect(open.body.error.details.fields[0].path).toMatch(/^boundary/);

    await request(http)
      .patch(`/v1/admin/municipalities/${created.body.id}`)
      .set(admin)
      .send({ boundary: squareAround(21, 21), status: 'active' })
      .expect(200);
  });

  it('is for the platform admin only', async () => {
    const manager = (await signIn(app, SEEDED.manager)).accessToken;
    await request(http)
      .get('/v1/admin/municipalities')
      .set('Authorization', `Bearer ${manager}`)
      .expect(403);
    await request(http).post('/v1/admin/municipalities').send({}).expect(401);
  });

  it('lets the admin send any account a new setup link', async () => {
    const town = await onboardMunicipality(app, adminToken);
    made.push(town);

    const link = await request(http)
      .post(`/v1/admin/accounts/${town.managerId}/setup-link`)
      .set(admin)
      .expect(201);
    expect(link.body.purpose).toBe('reset');
    const reset = await request(http)
      .post('/v1/auth/setup-password')
      .send({ token: link.body.setupToken, password: 'brand-new-password' })
      .expect(200);
    expect(reset.body.staff.id).toBe(town.managerId);
  });
});
