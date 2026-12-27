import type { INestApplication } from '@nestjs/common';
import {
  TenantDbProvider,
  createIssueFromReport,
  newId,
  newRefCode,
  type MunicipalityDb,
} from '@nit/db';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { SEEDED, signIn, startApp } from './support/app.js';
import { dropMunicipality, onboardMunicipality } from './support/municipality.js';

interface Entry {
  id: number;
  action: string;
  actor: { id: string; displayName: string | null };
  target: { type: string; id: string };
  data: Record<string, unknown>;
  at: string;
}

/** Everything staff change in a municipality is on record, for its managers only. */
describe('Audit log (e2e)', () => {
  let app: INestApplication;
  let http: ReturnType<INestApplication['getHttpServer']>;
  let town: Awaited<ReturnType<typeof onboardMunicipality>>;
  let townDb: MunicipalityDb;
  let manager: Record<string, string>;
  let demoManager: Record<string, string>;
  let adminId: string;
  let roleId: string;
  let officerId: string;
  let officer: Record<string, string>;
  let issueId: string;
  let refCode: string;

  const log = (query: Record<string, unknown> = {}, as = manager) =>
    request(http).get('/v1/staff/audit-log').query(query).set(as);
  const entries = async (query: Record<string, unknown> = {}): Promise<Entry[]> =>
    (await log({ limit: 100, ...query }).expect(200)).body.items;

  beforeAll(async () => {
    app = await startApp();
    http = app.getHttpServer();
    const admin = await signIn(app, SEEDED.admin);
    adminId = admin.staff.id;
    town = await onboardMunicipality(app, admin.accessToken);
    townDb = await app.get(TenantDbProvider).forMunicipality(town.id);
    manager = { Authorization: `Bearer ${town.managerToken}` };
    demoManager = { Authorization: `Bearer ${(await signIn(app, SEEDED.manager)).accessToken}` };

    const role = await request(http)
      .post('/v1/staff/field-roles')
      .set(manager)
      .send({ name: { en: 'Roads' }, description: { en: 'Roads' }, categories: ['pothole'] })
      .expect(201);
    roleId = role.body.id;
    const invited = await request(http)
      .post('/v1/staff/members')
      .set(manager)
      .send({
        email: `${town.slug}-officer@e2e.test`,
        displayName: 'Town Officer',
        role: 'field_officer',
        fieldRoleId: roleId,
      })
      .expect(201);
    officerId = invited.body.member.id;
    const signedIn = await request(http)
      .post('/v1/auth/setup-password')
      .send({ token: invited.body.setupLink.setupToken, password: 'officer-password-1' })
      .expect(200);
    officer = { Authorization: `Bearer ${signedIn.body.accessToken}` };

    const reportId = newId('report');
    refCode = newRefCode();
    ({ issueId } = await townDb.transaction((tx) =>
      createIssueFromReport(tx, {
        reportId,
        refCode,
        status: 'reported',
        category: 'pothole',
        severity: 'medium',
        title: { en: 'Pothole' },
        description: null,
        location: town.center,
        fieldRoleId: roleId,
        needsReview: false,
        reportedAt: new Date(),
        photos: [{ path: `reports/${reportId}.jpg`, contentType: 'image/jpeg', bytes: 10 }],
      }),
    ));
  });

  afterAll(async () => {
    if (town) await dropMunicipality(app, town.id, town.slug);
    await app.close();
  });

  it('records who invited whom, including the platform admin who added the manager', async () => {
    const all = await entries();
    expect(all.map((entry) => entry.action)).toEqual([
      'staff.password_set',
      'staff.invited',
      'field_role.created',
      'staff.password_set',
      'staff.invited',
    ]);
    // Choosing a password is done by the person, to their own account.
    expect(all[0]).toMatchObject({
      actor: { id: officerId, displayName: 'Town Officer' },
      target: { type: 'staff', id: officerId },
      data: {},
    });
    expect(all[1]).toMatchObject({
      actor: { id: town.managerId, displayName: 'Test Manager' },
      target: { type: 'staff', id: officerId },
      data: { role: 'field_officer', fieldRoleId: roleId },
    });
    expect(all[2]).toMatchObject({ target: { type: 'field_role', id: roleId } });
    // The admin is not staff of the municipality, so there is no name to show.
    expect(all[4]).toMatchObject({
      actor: { id: adminId, displayName: null },
      target: { type: 'staff', id: town.managerId },
      data: { role: 'municipality_manager' },
    });
    expect(Date.parse(all[1]!.at)).not.toBeNaN();
  });

  it('records each staff change to an issue, and nothing the system or residents did', async () => {
    await request(http)
      .post(`/v1/staff/issues/${issueId}/status`)
      .set(officer)
      .send({ to: 'acknowledged', version: 1, note: 'A private note' })
      .expect(200);
    await request(http)
      .patch(`/v1/staff/issues/${issueId}/assignment`)
      .set(manager)
      .send({ assigneeId: officerId, version: 2 })
      .expect(200);
    await request(http)
      .patch(`/v1/staff/issues/${issueId}/classification`)
      .set(manager)
      .send({ severity: 'high', version: 3 })
      .expect(200);

    const ofIssue = await entries({ targetId: issueId });
    expect(ofIssue.map((entry) => [entry.action, entry.actor.displayName])).toEqual([
      ['issue.classified', 'Test Manager'],
      ['issue.assigned', 'Test Manager'],
      ['issue.status_changed', 'Town Officer'],
    ]);
    expect(ofIssue[2]!.data).toEqual({
      refCode,
      fromStatus: 'reported',
      toStatus: 'acknowledged',
    });
    expect(ofIssue[1]!.data).toMatchObject({ refCode, assigneeId: officerId });
    expect(ofIssue[0]!.data).toMatchObject({
      severity: 'high',
      previous: { category: 'pothole', severity: 'medium' },
    });
    // The note a person typed stays in the issue's own history.
    expect(JSON.stringify(ofIssue)).not.toContain('A private note');
  });

  it('records staff and field role updates with the fields that changed', async () => {
    await request(http)
      .patch(`/v1/staff/field-roles/${roleId}`)
      .set(manager)
      .send({ categories: ['pothole', 'road_damage'] })
      .expect(200);
    // Nothing changes: nothing to record.
    await request(http)
      .patch(`/v1/staff/members/${officerId}`)
      .set(manager)
      .send({ displayName: 'Town Officer' })
      .expect(200);
    await request(http)
      .patch(`/v1/staff/members/${officerId}`)
      .set(manager)
      .send({ role: 'viewer' })
      .expect(200);
    await request(http).post(`/v1/staff/members/${officerId}/setup-link`).set(manager).expect(201);

    const ofOfficer = await entries({ targetType: 'staff', targetId: officerId });
    expect(ofOfficer.map((entry) => entry.action)).toEqual([
      'staff.setup_link_sent',
      'staff.updated',
      'staff.password_set',
      'staff.invited',
    ]);
    expect(ofOfficer[0]!.data).toEqual({ purpose: 'reset' });
    // A viewer has no team, so the team went with the role.
    expect(ofOfficer[1]!.data).toEqual({
      changed: ['role', 'fieldRoleId'],
      role: 'viewer',
      active: true,
    });
    const ofRole = await entries({ targetType: 'field_role' });
    expect(ofRole[0]).toMatchObject({
      action: 'field_role.updated',
      data: { changed: ['categories'] },
    });
    // Secrets never reach the log.
    expect(JSON.stringify((await entries()).map((entry) => entry.data))).not.toMatch(
      /tok_|setupToken|password/i,
    );
  });

  it('records sign-ins and password changes, and only the ones that worked', async () => {
    const signInAs = (password: string) =>
      request(http).post('/v1/auth/sign-in').send({ email: town.managerEmail, password });
    await signInAs('not-the-password').expect(401);
    await signInAs(town.managerPassword).expect(200);
    const change = (currentPassword: string) =>
      request(http)
        .post('/v1/auth/password')
        .set(manager)
        .send({ currentPassword, newPassword: 'another-long-password-2' });
    await change('not-the-password').expect(400);
    await change(town.managerPassword).expect(200);

    const self = { actor: { id: town.managerId }, target: { type: 'staff', id: town.managerId } };
    const signIns = await entries({ action: 'staff.signed_in' });
    expect(signIns).toHaveLength(1);
    expect(signIns[0]).toMatchObject(self);
    const changes = await entries({ action: 'staff.password_changed' });
    expect(changes).toHaveLength(1);
    expect(changes[0]).toMatchObject(self);
  });

  it('filters by the person and pages through the whole log without repeats', async () => {
    const all = await entries();
    const byOfficer = await entries({ actorId: officerId });
    expect(byOfficer.map((entry) => entry.action)).toEqual([
      'issue.status_changed',
      'staff.password_set',
    ]);

    const seen: number[] = [];
    let cursor: string | null | undefined;
    do {
      const page = await log({ limit: 3, ...(cursor ? { cursor } : {}) }).expect(200);
      expect(page.body.items.length).toBeLessThanOrEqual(3);
      seen.push(...page.body.items.map((entry: Entry) => entry.id));
      cursor = page.body.nextCursor;
    } while (cursor);
    expect(seen).toEqual(all.map((entry) => entry.id));
    expect(seen).toEqual([...seen].sort((a, b) => b - a));
  });

  it('is for managers of that municipality only', async () => {
    await request(http).get('/v1/staff/audit-log').expect(401);
    // Neither the officer's old token nor a field officer of another municipality.
    expect((await log({}, officer)).status).toBe(403);
    const roads = { Authorization: `Bearer ${(await signIn(app, SEEDED.roads)).accessToken}` };
    expect((await log({}, roads)).status).toBe(403);

    // Another municipality's manager reads their own log, never this one.
    const other = await log({ targetId: issueId, limit: 100 }, demoManager).expect(200);
    expect(other.body.items).toEqual([]);
    const otherAll = await log({ limit: 100 }, demoManager).expect(200);
    expect(otherAll.body.items.some((entry: Entry) => entry.actor.id === town.managerId)).toBe(
      false,
    );
  });

  it('rejects filters it does not know', async () => {
    const bad = await log({ targetType: 'report' }).expect(400);
    expect(bad.body.error.details.fields[0]).toMatchObject({ path: 'targetType' });
    await log({ action: 'staff.promoted' }).expect(400);
    await log({ cursor: 'not-a-cursor' }).expect(400);
    await log({ anything: 'else' }).expect(400);
  });
});
