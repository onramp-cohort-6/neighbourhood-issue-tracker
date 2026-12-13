import type { INestApplication } from '@nestjs/common';
import {
  TenantDbProvider,
  createIssueFromReport,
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
import { SEEDED, signIn, startApp } from './support/app.js';
import { dropMunicipality, onboardMunicipality } from './support/municipality.js';

const { issue, outbox, fieldRole } = municipalitySchema;
const { issueIndex } = mainSchema;

/**
 * Two municipalities side by side: the demo one and a fresh one. Every staff route is
 * tried with the other municipality's IDs, and must answer exactly as if the record
 * did not exist: 404, never 403, so not even its existence leaks.
 */
describe('Tenant isolation between municipalities (e2e)', () => {
  let app: INestApplication;
  let http: ReturnType<INestApplication['getHttpServer']>;
  let mainDb: MainDb;
  let demoDb: MunicipalityDb;
  let town: Awaited<ReturnType<typeof onboardMunicipality>>;
  let demo: Record<string, string>;
  let other: Record<string, string>;
  let demoIssue: string;
  let demoRole: string;
  let demoMember: string;
  let townRole: string;

  beforeAll(async () => {
    app = await startApp();
    http = app.getHttpServer();
    mainDb = app.get(MAIN_DB);
    demoDb = await app.get(TenantDbProvider).forMunicipality('mun_demo');
    const admin = (await signIn(app, SEEDED.admin)).accessToken;
    town = await onboardMunicipality(app, admin);
    demo = { Authorization: `Bearer ${(await signIn(app, SEEDED.manager)).accessToken}` };
    other = { Authorization: `Bearer ${town.managerToken}` };

    const [role] = await demoDb.select({ id: fieldRole.id }).from(fieldRole).limit(1);
    demoRole = role!.id;
    const { issueId } = await demoDb.transaction((tx) =>
      createIssueFromReport(tx, {
        reportId: newId('report'),
        refCode: newRefCode(),
        status: 'reported',
        category: 'pothole',
        severity: 'medium',
        title: { en: 'Demo only' },
        description: null,
        location: { lat: 33.98, lng: 35.63 },
        fieldRoleId: demoRole,
        needsReview: false,
        reportedAt: new Date(),
        photos: [],
      }),
    );
    demoIssue = issueId;
    const roads = await request(http)
      .get('/v1/auth/me')
      .set({
        Authorization: `Bearer ${(await signIn(app, SEEDED.roads)).accessToken}`,
      });
    demoMember = roads.body.id;
    const created = await request(http)
      .post('/v1/staff/field-roles')
      .set(other)
      .send({ name: { en: 'Town roads' }, description: { en: 'Roads' }, categories: ['pothole'] })
      .expect(201);
    townRole = created.body.id;
  });

  afterAll(async () => {
    await demoDb.delete(outbox).where(inArray(outbox.aggregateId, [demoIssue]));
    await demoDb.delete(issue).where(inArray(issue.id, [demoIssue]));
    await mainDb.delete(issueIndex).where(inArray(issueIndex.issueId, [demoIssue]));
    if (town) await dropMunicipality(app, town.id, town.slug);
    await app.close();
  });

  it("does not list or show another municipality's issues", async () => {
    const list = await request(http).get('/v1/staff/issues').set(other).expect(200);
    expect(list.body.items).toEqual([]);
    const one = await request(http).get(`/v1/staff/issues/${demoIssue}`).set(other).expect(404);
    expect(one.body.error.code).toBe('NOT_FOUND');
    const summary = await request(http).get('/v1/staff/dashboard/summary').set(other).expect(200);
    expect(JSON.stringify(summary.body)).not.toContain(demoIssue);
  });

  it("cannot change another municipality's issue", async () => {
    await request(http)
      .post(`/v1/staff/issues/${demoIssue}/status`)
      .set(other)
      .send({ to: 'acknowledged', version: 1 })
      .expect(404);
    await request(http)
      .patch(`/v1/staff/issues/${demoIssue}/assignment`)
      .set(other)
      .send({ fieldRoleId: townRole, version: 1 })
      .expect(404);
    // Its own team cannot be given someone else's issue, nor its issue someone else's team.
    await request(http)
      .patch(`/v1/staff/issues/${demoIssue}/assignment`)
      .set(demo)
      .send({ fieldRoleId: townRole, version: 1 })
      .expect(400);

    const [row] = await demoDb
      .select()
      .from(issue)
      .where(inArray(issue.id, [demoIssue]));
    expect(row).toMatchObject({ status: 'reported', fieldRoleId: demoRole, version: 1 });
  });

  it("cannot see or change another municipality's teams and staff", async () => {
    const roles = await request(http).get('/v1/staff/field-roles').set(other).expect(200);
    expect(roles.body.items.map((r: { id: string }) => r.id)).toEqual([townRole]);
    await request(http)
      .patch(`/v1/staff/field-roles/${demoRole}`)
      .set(other)
      .send({ active: false })
      .expect(404);

    const members = await request(http).get('/v1/staff/members').set(other).expect(200);
    expect(members.body.items.map((m: { id: string }) => m.id)).toEqual([town.managerId]);
    await request(http)
      .patch(`/v1/staff/members/${demoMember}`)
      .set(other)
      .send({ active: false })
      .expect(404);
    await request(http).post(`/v1/staff/members/${demoMember}/setup-link`).set(other).expect(404);

    // A new member cannot be put on another municipality's team.
    const response = await request(http)
      .post('/v1/staff/members')
      .set(other)
      .send({
        email: `cross-${town.slug}@e2e.test`,
        displayName: 'X',
        role: 'field_officer',
        fieldRoleId: demoRole,
      })
      .expect(400);
    expect(response.body.error.details.fields[0]).toMatchObject({ path: 'fieldRoleId' });
  });

  it('keeps the demo municipality unaware of the new one', async () => {
    const roles = await request(http).get('/v1/staff/field-roles').set(demo).expect(200);
    expect(roles.body.items.map((r: { id: string }) => r.id)).not.toContain(townRole);
    const members = await request(http).get('/v1/staff/members').set(demo).expect(200);
    expect(members.body.items.map((m: { id: string }) => m.id)).not.toContain(town.managerId);
  });

  it('routes residents by location to the right municipality', async () => {
    const there = await request(http).get('/v1/geo/resolve').query(town.center).expect(200);
    expect(there.body.municipality.id).toBe(town.id);
    const here = await request(http)
      .get('/v1/geo/resolve')
      .query({ lat: 33.98, lng: 35.63 })
      .expect(200);
    expect(here.body.municipality.id).toBe('mun_demo');
  });
});
