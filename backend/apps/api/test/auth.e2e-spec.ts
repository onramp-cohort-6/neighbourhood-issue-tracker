import type { INestApplication } from '@nestjs/common';
import { LOGIN_MAX_FAILURES } from '@nit/shared';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { SEEDED, seedPassword, signIn, startApp } from './support/app.js';

// Needs the docker-compose services, migrated and seeded.
describe('Staff sign-in (e2e)', () => {
  let app: INestApplication;
  let http: ReturnType<INestApplication['getHttpServer']>;

  beforeAll(async () => {
    app = await startApp();
    http = app.getHttpServer();
  });

  afterAll(async () => {
    await app.close();
  });

  it('signs in with email in any case and returns tokens and the profile', async () => {
    const response = await request(http)
      .post('/v1/auth/sign-in')
      .send({ email: 'Manager@Demo.TEST', password: seedPassword() })
      .expect(200);

    expect(response.body).toMatchObject({
      accessToken: expect.any(String),
      refreshToken: expect.stringMatching(/^ses_[0-9a-z]{26}\./),
      staff: { email: SEEDED.manager, role: 'municipality_manager', municipalityId: 'mun_demo' },
    });
  });

  it('gives the same answer for a wrong password and an unknown email', async () => {
    const wrongPassword = await request(http)
      .post('/v1/auth/sign-in')
      .send({ email: SEEDED.roads, password: 'not-the-password' })
      .expect(401);
    const unknown = await request(http)
      .post('/v1/auth/sign-in')
      .send({ email: `nobody-${Date.now()}@demo.test`, password: 'whatever' })
      .expect(401);

    expect(wrongPassword.body.error.code).toBe('INVALID_CREDENTIALS');
    expect(unknown.body.error.code).toBe('INVALID_CREDENTIALS');
    expect(wrongPassword.body.error.message).toBe(unknown.body.error.message);
  });

  it(`locks an email after ${LOGIN_MAX_FAILURES} failures, even before checking the password`, async () => {
    const email = `locked-${Date.now()}@demo.test`;
    for (let i = 0; i < LOGIN_MAX_FAILURES; i++) {
      await request(http).post('/v1/auth/sign-in').send({ email, password: 'x' }).expect(401);
    }

    const locked = await request(http)
      .post('/v1/auth/sign-in')
      .send({ email, password: 'x' })
      .expect(429);
    expect(locked.body.error.code).toBe('RATE_LIMITED');
    expect(Number(locked.headers['retry-after'])).toBeGreaterThan(0);
  });

  it('cannot be raced past the lockout with parallel attempts', async () => {
    const email = `raced-${Date.now()}@demo.test`;
    const answers = await Promise.all(
      Array.from({ length: LOGIN_MAX_FAILURES + 10 }, () =>
        request(http).post('/v1/auth/sign-in').send({ email, password: 'x' }),
      ),
    );

    const checked = answers.filter((answer) => answer.status === 401).length;
    expect(checked).toBe(LOGIN_MAX_FAILURES);
    expect(answers.filter((answer) => answer.status === 429)).toHaveLength(10);
  });

  it('GET /v1/auth/me needs a valid token', async () => {
    const { accessToken } = await signIn(app, SEEDED.roads);

    const me = await request(http)
      .get('/v1/auth/me')
      .set('Authorization', `Bearer ${accessToken}`)
      .expect(200);
    expect(me.body).toMatchObject({ email: SEEDED.roads, role: 'field_officer' });

    const missing = await request(http).get('/v1/auth/me').expect(401);
    expect(missing.body.error.code).toBe('UNAUTHENTICATED');
    await request(http).get('/v1/auth/me').set('Authorization', 'Bearer garbage').expect(401);
  });

  it('rotates the refresh token on every use', async () => {
    const first = await signIn(app, SEEDED.lighting);

    const second = await request(http)
      .post('/v1/auth/refresh')
      .send({ refreshToken: first.refreshToken })
      .expect(200);
    expect(second.body.refreshToken).not.toBe(first.refreshToken);

    const third = await request(http)
      .post('/v1/auth/refresh')
      .send({ refreshToken: second.body.refreshToken })
      .expect(200);
    await request(http)
      .get('/v1/auth/me')
      .set('Authorization', `Bearer ${third.body.accessToken}`)
      .expect(200);
  });

  it('revokes the whole session when a used refresh token comes back', async () => {
    const first = await signIn(app, SEEDED.sanitation);
    const second = await request(http)
      .post('/v1/auth/refresh')
      .send({ refreshToken: first.refreshToken })
      .expect(200);

    // The old token again: someone has a copy.
    const reused = await request(http)
      .post('/v1/auth/refresh')
      .send({ refreshToken: first.refreshToken })
      .expect(401);
    expect(reused.body.error.code).toBe('UNAUTHENTICATED');

    // The legitimate holder is signed out too.
    await request(http)
      .post('/v1/auth/refresh')
      .send({ refreshToken: second.body.refreshToken })
      .expect(401);
  });

  it('sign-out ends the session', async () => {
    const session = await signIn(app, SEEDED.manager);

    await request(http)
      .post('/v1/auth/sign-out')
      .set('Authorization', `Bearer ${session.accessToken}`)
      .expect(200, { signedOut: true });

    await request(http)
      .post('/v1/auth/refresh')
      .send({ refreshToken: session.refreshToken })
      .expect(401);
  });

  it('rejects a malformed refresh token with a validation code', async () => {
    const response = await request(http)
      .post('/v1/auth/refresh')
      .send({ refreshToken: 'nope' })
      .expect(400);
    expect(response.body.error.details.fields[0]).toMatchObject({
      path: 'refreshToken',
      code: 'INVALID_FORMAT',
    });
  });
});
