import type { INestApplication } from '@nestjs/common';
import {
  TenantDbProvider,
  inArray,
  mainSchema,
  municipalitySchema,
  sql,
  type MainDb,
} from '@nit/db';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { MAIN_DB } from '../src/infra/database/database.module.js';
import { Mailer } from '../src/infra/mail/mailer.js';
import { SEEDED, signIn, startApp } from './support/app.js';

const { account } = mainSchema;
const { staff, fieldRole } = municipalitySchema;

describe('Staff accounts and passwords (e2e)', () => {
  let app: INestApplication;
  let http: ReturnType<INestApplication['getHttpServer']>;
  let mainDb: MainDb;
  let manager: Record<string, string>;
  let roadsRoleId: string;
  const created: string[] = [];
  const run = Date.now().toString(36);

  beforeAll(async () => {
    app = await startApp();
    http = app.getHttpServer();
    mainDb = app.get(MAIN_DB);
    manager = { Authorization: `Bearer ${(await signIn(app, SEEDED.manager)).accessToken}` };
    const db = await app.get(TenantDbProvider).forMunicipality('mun_demo');
    const [role] = await db.select({ id: fieldRole.id }).from(fieldRole).limit(1);
    roadsRoleId = role!.id;
  });

  afterAll(async () => {
    if (created.length > 0) {
      const db = await app.get(TenantDbProvider).forMunicipality('mun_demo');
      await db.delete(staff).where(inArray(staff.accountId, created));
      await mainDb.delete(account).where(inArray(account.id, created));
    }
    await app.close();
  });

  async function invite(name: string) {
    const email = `${name}-${run}@e2e.test`;
    const response = await request(http)
      .post('/v1/staff/members')
      .set(manager)
      .send({ email, displayName: name, role: 'field_officer', fieldRoleId: roadsRoleId })
      .expect(201);
    created.push(response.body.member.id);
    return { email, ...response.body } as {
      email: string;
      member: { id: string };
      setupLink: { setupToken: string; purpose: string };
    };
  }

  const setup = (token: string, password: string) =>
    request(http).post('/v1/auth/setup-password').send({ token, password });

  it('invites a field officer who then chooses a password and signs in', async () => {
    const invited = await invite('officer');
    expect(invited.member).toMatchObject({
      role: 'field_officer',
      fieldRoleId: roadsRoleId,
      active: true,
    });
    expect(invited.setupLink.purpose).toBe('invite');

    // Cannot sign in before choosing a password.
    await request(http)
      .post('/v1/auth/sign-in')
      .send({ email: invited.email, password: 'anything-at-all' })
      .expect(401);

    const done = await setup(invited.setupLink.setupToken, 'first-password-1').expect(200);
    expect(done.body.staff).toMatchObject({ email: invited.email, role: 'field_officer' });
    await request(http)
      .get('/v1/staff/issues')
      .set('Authorization', `Bearer ${done.body.accessToken}`)
      .expect(200);

    // The link works once.
    const again = await setup(invited.setupLink.setupToken, 'other-password-1').expect(400);
    expect(again.body.error.code).toBe('INVALID_SETUP_TOKEN');
    await request(http)
      .post('/v1/auth/sign-in')
      .send({ email: invited.email, password: 'first-password-1' })
      .expect(200);
  });

  it('invites a viewer without a team, and takes the team away from an officer made viewer', async () => {
    const email = `viewer-${run}@e2e.test`;
    const invited = await request(http)
      .post('/v1/staff/members')
      .set(manager)
      .send({ email, displayName: 'Viewer', role: 'viewer', fieldRoleId: roadsRoleId })
      .expect(201);
    created.push(invited.body.member.id);
    expect(invited.body.member).toMatchObject({ role: 'viewer', fieldRoleId: null });

    const officer = await invite('officer-to-viewer');
    const changed = await request(http)
      .patch(`/v1/staff/members/${officer.member.id}`)
      .set(manager)
      .send({ role: 'viewer' })
      .expect(200);
    expect(changed.body).toMatchObject({ role: 'viewer', fieldRoleId: null });
  });

  it('emails the setup link, and still invites when the email fails', async () => {
    const mailer = app.get(Mailer);
    const send = vi.spyOn(mailer, 'send');
    try {
      const invited = await invite('emailed');
      expect(send).toHaveBeenCalledTimes(1);
      const message = send.mock.calls[0]![0];
      expect(message.to).toBe(invited.email);
      expect(message.text).toContain(encodeURIComponent(invited.setupLink.setupToken));

      send.mockRejectedValueOnce(new Error('mail provider down'));
      const second = await invite('unemailed');
      expect(second.setupLink.purpose).toBe('invite');
    } finally {
      send.mockRestore();
    }
  });

  it('refuses a taken email, a bad field role and non-managers, with codes', async () => {
    const taken = await request(http)
      .post('/v1/staff/members')
      .set(manager)
      .send({ email: SEEDED.roads.toUpperCase(), displayName: 'Copy', role: 'field_officer' })
      .expect(400);
    expect(taken.body.error.details.fields[0]).toMatchObject({
      path: 'email',
      code: 'ALREADY_EXISTS',
    });

    const badRole = await request(http)
      .post('/v1/staff/members')
      .set(manager)
      .send({
        email: `badrole-${run}@e2e.test`,
        displayName: 'X',
        role: 'field_officer',
        fieldRoleId: 'rol_00000000000000000000000000',
      })
      .expect(400);
    expect(badRole.body.error.details.fields[0]).toMatchObject({
      path: 'fieldRoleId',
      code: 'INVALID_VALUE',
    });

    const officer = (await signIn(app, SEEDED.roads)).accessToken;
    await request(http)
      .post('/v1/staff/members')
      .set('Authorization', `Bearer ${officer}`)
      .send({ email: `nope-${run}@e2e.test`, displayName: 'X', role: 'field_officer' })
      .expect(403);
  });

  it('only the newest setup link works', async () => {
    const invited = await invite('relinked');
    const fresh = await request(http)
      .post(`/v1/staff/members/${invited.member.id}/setup-link`)
      .set(manager)
      .expect(201);
    expect(fresh.body.purpose).toBe('invite');

    await setup(invited.setupLink.setupToken, 'some-password-1').expect(400);
    await setup(fresh.body.setupToken, 'some-password-1').expect(200);
  });

  it('deactivates a member everywhere, and reactivates them', async () => {
    const invited = await invite('leaver');
    const session = (await setup(invited.setupLink.setupToken, 'leaver-password-1').expect(200))
      .body;

    const off = await request(http)
      .patch(`/v1/staff/members/${invited.member.id}`)
      .set(manager)
      .send({ active: false })
      .expect(200);
    expect(off.body.active).toBe(false);

    await request(http)
      .post('/v1/auth/refresh')
      .send({ refreshToken: session.refreshToken })
      .expect(401);
    await request(http)
      .post('/v1/auth/sign-in')
      .send({ email: invited.email, password: 'leaver-password-1' })
      .expect(401);
    // The access token in hand stops working on municipality routes at once.
    await request(http)
      .get('/v1/staff/issues')
      .set('Authorization', `Bearer ${session.accessToken}`)
      .expect(403);
    const link = await request(http)
      .post(`/v1/staff/members/${invited.member.id}/setup-link`)
      .set(manager)
      .expect(409);
    expect(link.body.error.code).toBe('ACCOUNT_DISABLED');

    await request(http)
      .patch(`/v1/staff/members/${invited.member.id}`)
      .set(manager)
      .send({ active: true, role: 'municipality_manager' })
      .expect(200);
    const back = await request(http)
      .post('/v1/auth/sign-in')
      .send({ email: invited.email, password: 'leaver-password-1' })
      .expect(200);
    expect(back.body.staff.role).toBe('municipality_manager');
  });

  it('does not let a manager demote or deactivate themselves', async () => {
    const me = await request(http).get('/v1/auth/me').set(manager).expect(200);
    const response = await request(http)
      .patch(`/v1/staff/members/${me.body.id}`)
      .set(manager)
      .send({ active: false })
      .expect(403);
    expect(response.body.error.details.reason).toBe('SELF');
  });

  it("ends a demoted manager's access at once: an old token cannot promote itself back", async () => {
    const peer = await invite('peer');
    await setup(peer.setupLink.setupToken, 'peer-password-1').expect(200);
    await request(http)
      .patch(`/v1/staff/members/${peer.member.id}`)
      .set(manager)
      .send({ role: 'municipality_manager' })
      .expect(200);
    const signedIn = await request(http)
      .post('/v1/auth/sign-in')
      .send({ email: peer.email, password: 'peer-password-1' })
      .expect(200);
    const peerAuth = { Authorization: `Bearer ${signedIn.body.accessToken}` };

    // The other manager demotes them. Their access token still says manager.
    await request(http)
      .patch(`/v1/staff/members/${peer.member.id}`)
      .set(manager)
      .send({ role: 'field_officer', fieldRoleId: roadsRoleId })
      .expect(200);

    const promoteSelf = await request(http)
      .patch(`/v1/staff/members/${peer.member.id}`)
      .set(peerAuth)
      .send({ role: 'municipality_manager' })
      .expect(401);
    expect(promoteSelf.body.error.details.reason).toBe('ROLE_CHANGED');
    await request(http)
      .post('/v1/auth/refresh')
      .send({ refreshToken: signedIn.body.refreshToken })
      .expect(401);
    const db = await app.get(TenantDbProvider).forMunicipality('mun_demo');
    const [row] = await db
      .select({ role: staff.role })
      .from(staff)
      .where(inArray(staff.accountId, [peer.member.id]));
    expect(row?.role).toBe('field_officer');
  });

  it('refuses a password reset link for a peer manager', async () => {
    const peer = await invite('peer-reset');
    await setup(peer.setupLink.setupToken, 'peer-password-2').expect(200);
    await request(http)
      .patch(`/v1/staff/members/${peer.member.id}`)
      .set(manager)
      .send({ role: 'municipality_manager' })
      .expect(200);
    const response = await request(http)
      .post(`/v1/staff/members/${peer.member.id}/setup-link`)
      .set(manager)
      .expect(403);
    expect(response.body.error.details.reason).toBe('PEER_ACCOUNT');
    // Back to field officer, so later tests see only the seeded manager.
    await request(http)
      .patch(`/v1/staff/members/${peer.member.id}`)
      .set(manager)
      .send({ role: 'field_officer', fieldRoleId: roadsRoleId })
      .expect(200);
  });

  it('keeps one manager when two demote each other at the same moment', async () => {
    const peer = await invite('peer-race');
    await setup(peer.setupLink.setupToken, 'peer-password-3').expect(200);
    await request(http)
      .patch(`/v1/staff/members/${peer.member.id}`)
      .set(manager)
      .send({ role: 'municipality_manager' })
      .expect(200);
    const signedIn = await request(http)
      .post('/v1/auth/sign-in')
      .send({ email: peer.email, password: 'peer-password-3' })
      .expect(200);
    const peerAuth = { Authorization: `Bearer ${signedIn.body.accessToken}` };
    const me = await request(http).get('/v1/auth/me').set(manager).expect(200);
    const db = await app.get(TenantDbProvider).forMunicipality('mun_demo');
    // Earlier tests may leave other managers behind; this check needs exactly two.
    await db
      .update(staff)
      .set({ active: false })
      .where(
        sql`${staff.role} = 'municipality_manager' and ${staff.active} and ${staff.accountId} not in (${me.body.id}, ${peer.member.id})`,
      );

    const [first, second] = await Promise.all([
      request(http)
        .patch(`/v1/staff/members/${peer.member.id}`)
        .set(manager)
        .send({ active: false }),
      request(http).patch(`/v1/staff/members/${me.body.id}`).set(peerAuth).send({ active: false }),
    ]);
    expect([first.status, second.status].sort()).toEqual([200, 403]);
    const [managerCount] = await db
      .select({ count: sql<number>`count(*)::int` })
      .from(staff)
      .where(sql`${staff.role} = 'municipality_manager' and ${staff.active}`);
    expect(managerCount?.count).toBe(1);

    // Put the seeded manager back if the race went the other way.
    if (first.status === 403) {
      await db
        .update(staff)
        .set({ active: true })
        .where(inArray(staff.accountId, [me.body.id]));
      await mainDb
        .update(account)
        .set({ status: 'active' })
        .where(inArray(account.id, [me.body.id]));
    }
  });

  it('changes a password, keeping only the current session', async () => {
    const invited = await invite('changer');
    const first = (await setup(invited.setupLink.setupToken, 'changer-password-1').expect(200))
      .body;
    const second = (
      await request(http)
        .post('/v1/auth/sign-in')
        .send({ email: invited.email, password: 'changer-password-1' })
        .expect(200)
    ).body;
    const auth = { Authorization: `Bearer ${first.accessToken}` };

    const wrong = await request(http)
      .post('/v1/auth/password')
      .set(auth)
      .send({ currentPassword: 'not-it', newPassword: 'changer-password-2' })
      .expect(400);
    expect(wrong.body.error.details.fields[0]).toMatchObject({
      path: 'currentPassword',
      code: 'INVALID',
    });

    const short = await request(http)
      .post('/v1/auth/password')
      .set(auth)
      .send({ currentPassword: 'changer-password-1', newPassword: 'short' })
      .expect(400);
    expect(short.body.error.details.fields[0]).toMatchObject({
      path: 'newPassword',
      code: 'TOO_SMALL',
    });

    await request(http)
      .post('/v1/auth/password')
      .set(auth)
      .send({ currentPassword: 'changer-password-1', newPassword: 'changer-password-2' })
      .expect(200);

    await request(http)
      .post('/v1/auth/refresh')
      .send({ refreshToken: second.refreshToken })
      .expect(401);
    await request(http)
      .post('/v1/auth/refresh')
      .send({ refreshToken: first.refreshToken })
      .expect(200);
    await request(http)
      .post('/v1/auth/sign-in')
      .send({ email: invited.email, password: 'changer-password-2' })
      .expect(200);
  });

  it('refuses a malformed or unknown setup token', async () => {
    const malformed = await setup('not-a-token', 'some-password-1').expect(400);
    expect(malformed.body.error.code).toBe('VALIDATION_FAILED');
    const unknown = await setup(
      'tok_00000000000000000000000000.AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA',
      'some-password-1',
    ).expect(400);
    expect(unknown.body.error.code).toBe('INVALID_SETUP_TOKEN');
  });
});
