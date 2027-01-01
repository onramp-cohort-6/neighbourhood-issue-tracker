import type { INestApplication } from '@nestjs/common';
import { TenantDbProvider, sql, type MunicipalityDb } from '@nit/db';
import { AREAS_PER_MUNICIPALITY_MAX, AREA_MAX_POINTS } from '@nit/shared';
import request from 'supertest';
import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest';
import { SEEDED, signIn, startApp } from './support/app.js';
import { dropMunicipality, onboardMunicipality, squareAround } from './support/municipality.js';

type Headers = Record<string, string>;

/** A municipality's managers name the areas of their town and draw their outlines. */
describe('Areas of a municipality (e2e)', () => {
  let app: INestApplication;
  let http: ReturnType<INestApplication['getHttpServer']>;
  let town: Awaited<ReturnType<typeof onboardMunicipality>>;
  let townDb: MunicipalityDb;
  let manager: Headers;
  let viewer: Headers;
  let demoManager: Headers;

  const list = (as: Headers = manager) => request(http).get('/v1/staff/areas').set(as);
  const add = (body: object, as: Headers = manager) =>
    request(http).post('/v1/staff/areas').set(as).send(body);
  const change = (id: string, body: object, as: Headers = manager) =>
    request(http).patch(`/v1/staff/areas/${id}`).set(as).send(body);
  const remove = (id: string, as: Headers = manager) =>
    request(http).delete(`/v1/staff/areas/${id}`).set(as);
  const outline = (dLat = 0, dLng = 0) =>
    squareAround(town.center.lat + dLat, town.center.lng + dLng);
  const ring = (points: number[][]) => ({ type: 'Polygon', coordinates: [points] });
  const refusedFor = (response: { body: { error: { details: { fields: { path: string }[] } } } }) =>
    response.body.error.details.fields.map((field) => field.path);

  beforeAll(async () => {
    app = await startApp();
    http = app.getHttpServer();
    const admin = await signIn(app, SEEDED.admin);
    town = await onboardMunicipality(app, admin.accessToken);
    townDb = await app.get(TenantDbProvider).forMunicipality(town.id);
    manager = { Authorization: `Bearer ${town.managerToken}` };
    demoManager = { Authorization: `Bearer ${(await signIn(app, SEEDED.manager)).accessToken}` };

    const invited = await request(http)
      .post('/v1/staff/members')
      .set(manager)
      .send({ email: `${town.slug}-viewer@e2e.test`, displayName: 'Town Viewer', role: 'viewer' })
      .expect(201);
    const signedIn = await request(http)
      .post('/v1/auth/setup-password')
      .send({ token: invited.body.setupLink.setupToken, password: 'viewer-password-1' })
      .expect(200);
    viewer = { Authorization: `Bearer ${signedIn.body.accessToken}` };
  });

  // A test that fails half-way leaves nothing behind for the next one.
  afterEach(async () => {
    await townDb.execute(sql`delete from area`);
  });

  afterAll(async () => {
    if (town) await dropMunicipality(app, town.id, town.slug);
    await app.close();
  });

  it('keeps the name and the outline a manager gives, and shows them to all staff', async () => {
    const created = await add({ name: { en: 'Old Souk', ar: 'السوق القديم' }, boundary: outline() })
      .expect(201)
      .then((response) => response.body);
    expect(created.id).toMatch(/^are_[0-9a-z]{26}$/);
    expect(created.name).toEqual({ en: 'Old Souk', ar: 'السوق القديم' });
    // Stored as it was drawn: the same corners, to the seventh decimal (about a centimetre).
    expect(created.boundary.type).toBe('MultiPolygon');
    const corners = created.boundary.coordinates[0][0] as number[][];
    const drawn = outline().coordinates[0]!;
    expect(corners).toHaveLength(drawn.length);
    for (const [lng, lat] of drawn) {
      expect(
        corners.some((c) => Math.abs(c[0]! - lng!) < 1e-7 && Math.abs(c[1]! - lat!) < 1e-7),
      ).toBe(true);
    }

    for (const reader of [manager, viewer]) {
      const seen = (await list(reader).expect(200)).body.items;
      expect(seen).toEqual([created]);
    }
    await remove(created.id).expect(200);
  });

  it('lets only managers add, change and remove', async () => {
    const area = (await add({ name: { en: 'Harbour' }, boundary: outline() }).expect(201)).body;

    await request(http).get('/v1/staff/areas').expect(401);
    expect((await add({ name: { en: 'Mine' }, boundary: outline() }, viewer)).status).toBe(403);
    expect((await change(area.id, { name: { en: 'Mine' } }, viewer)).status).toBe(403);
    expect((await remove(area.id, viewer)).status).toBe(403);

    expect((await list().expect(200)).body.items).toEqual([area]);
    await remove(area.id).expect(200);
  });

  it('refuses an outline that is no outline, and a name that is none', async () => {
    const { lat, lng } = town.center;
    const open = ring([
      [lng, lat],
      [lng + 0.01, lat],
      [lng + 0.01, lat + 0.01],
      [lng, lat + 0.01],
    ]);
    // A bow tie: its two edges cross in the middle.
    const crossing = ring([
      [lng, lat],
      [lng + 0.01, lat + 0.01],
      [lng + 0.01, lat],
      [lng, lat + 0.01],
      [lng, lat],
    ]);
    const offTheMap = ring([
      [lng, 91],
      [lng + 0.01, 91],
      [lng + 0.01, 91.01],
      [lng, 91],
    ]);
    // A circle of more corners than an area may have.
    const crowded = ring(
      Array.from({ length: AREA_MAX_POINTS + 1 }, (_, i) => {
        const angle = (2 * Math.PI * (i % AREA_MAX_POINTS)) / AREA_MAX_POINTS;
        return [lng + 0.01 * Math.cos(angle), lat + 0.01 * Math.sin(angle)];
      }),
    );

    for (const boundary of [open, crossing, offTheMap, crowded, { type: 'Point' }, undefined]) {
      const refused = await add({ name: { en: 'Nowhere' }, boundary }).expect(400);
      expect(refused.body.error.code).toBe('VALIDATION_FAILED');
      expect(refusedFor(refused).every((path) => path.startsWith('boundary'))).toBe(true);
    }
    for (const name of [{}, { en: '' }, { en: 'x'.repeat(121) }, { xx: 'Nowhere' }, undefined]) {
      const refused = await add({ name, boundary: outline() }).expect(400);
      expect(refusedFor(refused).every((path) => path.startsWith('name'))).toBe(true);
    }
    await add({ name: { en: 'Nowhere' }, boundary: outline(), colour: 'red' }).expect(400);
    expect((await list().expect(200)).body.items).toEqual([]);
  });

  it('changes what is sent and leaves the rest', async () => {
    const area = (await add({ name: { en: 'Hill', ar: 'التلة' }, boundary: outline() }).expect(201))
      .body;

    const renamed = (await change(area.id, { name: { fr: 'Colline', en: 'The Hill' } }).expect(200))
      .body;
    expect(renamed.name).toEqual({ en: 'The Hill', ar: 'التلة', fr: 'Colline' });
    expect(renamed.boundary).toEqual(area.boundary);

    const moved = (await change(area.id, { boundary: outline(0.02, 0.02) }).expect(200)).body;
    expect(moved.name).toEqual(renamed.name);
    expect(moved.boundary).not.toEqual(area.boundary);
    expect((await list().expect(200)).body.items).toEqual([moved]);

    await change(area.id, {}).expect(400);
    await change(area.id, { boundary: { type: 'Polygon', coordinates: [] } }).expect(400);
    await change('are_00000000000000000000000000', { name: { en: 'None' } }).expect(404);
    await change('not-an-id', { name: { en: 'None' } }).expect(400);
    expect((await list().expect(200)).body.items).toEqual([moved]);

    await remove(area.id).expect(200);
    await remove(area.id).expect(404);
    expect((await list().expect(200)).body.items).toEqual([]);
  });

  it('keeps the areas of one municipality out of reach of another', async () => {
    const area = (await add({ name: { en: 'Ours' }, boundary: outline() }).expect(201)).body;

    const theirs = (await list(demoManager).expect(200)).body.items as { id: string }[];
    expect(theirs.map((other) => other.id)).not.toContain(area.id);
    await change(area.id, { name: { en: 'Theirs' } }, demoManager).expect(404);
    await remove(area.id, demoManager).expect(404);

    expect((await list().expect(200)).body.items).toEqual([area]);
    await remove(area.id).expect(200);
  });

  it('writes each change to the audit log', async () => {
    const area = (await add({ name: { en: 'Logged' }, boundary: outline() }).expect(201)).body;
    await change(area.id, { name: { en: 'Logged twice' } }).expect(200);
    await remove(area.id).expect(200);

    const log = await request(http)
      .get('/v1/staff/audit-log')
      .query({ targetId: area.id, limit: 10 })
      .set(manager)
      .expect(200);
    const entries = log.body.items as {
      action: string;
      actor: { id: string };
      target: { type: string };
      data: Record<string, unknown>;
    }[];
    expect(entries.map((entry) => entry.action)).toEqual([
      'area.deleted',
      'area.updated',
      'area.created',
    ]);
    expect(entries.every((entry) => entry.actor.id === town.managerId)).toBe(true);
    expect(entries.every((entry) => entry.target.type === 'area')).toBe(true);
    expect(entries[1]!.data).toEqual({ changed: ['name'] });
    // The name is in the entry of the removal: afterwards it is nowhere else.
    expect(entries[0]!.data).toEqual({ name: { en: 'Logged twice' } });
  });

  it('stops at the most areas a municipality may have', async () => {
    await townDb.execute(sql`
      insert into area (id, name_en, boundary)
      select 'are_' || lpad(n::text, 26, '0'), 'Filler ' || n,
             ST_Multi(ST_GeomFromText('POLYGON((10 10, 10.001 10, 10.001 10.001, 10 10))', 4326))::geography
      from generate_series(1, ${AREAS_PER_MUNICIPALITY_MAX}) n`);
    try {
      const refused = await add({ name: { en: 'One too many' }, boundary: outline() }).expect(400);
      expect(refused.body.error.details).toMatchObject({ reason: 'TOO_MANY_AREAS' });
      expect((await list().expect(200)).body.items).toHaveLength(AREAS_PER_MUNICIPALITY_MAX);
    } finally {
      await townDb.execute(sql`delete from area where name_en like 'Filler %'`);
    }
  });
});
