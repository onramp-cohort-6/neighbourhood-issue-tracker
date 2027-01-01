import type { INestApplication } from '@nestjs/common';
import { LOGO_MAX_BYTES } from '@nit/shared';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { SEEDED, removePhotos, signIn, startApp } from './support/app.js';

const PNG = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0]);
const DEMO = 'mun_demo';

describe('Logo and colour of a municipality and of the platform (e2e)', () => {
  let app: INestApplication;
  let http: ReturnType<INestApplication['getHttpServer']>;
  let manager: Record<string, string>;
  let admin: Record<string, string>;
  const bearer = async (email: string) => ({
    Authorization: `Bearer ${(await signIn(app, email)).accessToken}`,
  });

  async function demoBranding() {
    const list = await request(http).get('/v1/municipalities').expect(200);
    return (
      list.body.items as { id: string; branding: { themeColor: unknown; logoUrl: string } }[]
    ).find((item) => item.id === DEMO)?.branding;
  }

  beforeAll(async () => {
    app = await startApp();
    http = app.getHttpServer();
    manager = await bearer(SEEDED.manager);
    admin = await bearer(SEEDED.admin);
  });

  afterAll(async () => {
    await request(http).patch('/v1/staff/branding').set(manager).send({ themeColor: null });
    await request(http).delete('/v1/staff/branding/logo').set(manager);
    await request(http).patch('/v1/admin/branding').set(admin).send({ themeColor: null });
    await request(http).delete('/v1/admin/branding/logo').set(admin);
    await app.close();
  });

  it('shows residents the colour and logo the manager chose', async () => {
    const coloured = await request(http)
      .patch('/v1/staff/branding')
      .set(manager)
      .send({ themeColor: '#AB12CD' })
      .expect(200);
    expect(coloured.body.themeColor).toBe('#ab12cd');

    const withLogo = await request(http)
      .put('/v1/staff/branding/logo')
      .set(manager)
      .attach('photos', PNG, 'logo.png')
      .expect(200);
    // Filed under the municipality itself, so its logo is found without the database.
    expect(withLogo.body.logoUrl).toMatch(
      /^\/v1\/media\/branding\/mun_demo\/med_[0-9a-z]+\.png\?exp=\d+&sig=/,
    );

    const seen = await demoBranding();
    expect(seen?.themeColor).toBe('#ab12cd');
    const served = await request(http)
      .get(seen?.logoUrl ?? '')
      .expect(200);
    expect(served.headers['content-type']).toBe('image/png');

    // A new logo replaces the old one, which is deleted.
    const replaced = await request(http)
      .put('/v1/staff/branding/logo')
      .set(manager)
      .attach('photos', PNG, 'logo.png')
      .expect(200);
    await request(http).get(withLogo.body.logoUrl).expect(404);

    const removed = await request(http).delete('/v1/staff/branding/logo').set(manager).expect(200);
    expect(removed.body).toEqual({ themeColor: '#ab12cd', logoUrl: null });
    await request(http).get(replaced.body.logoUrl).expect(404);
    // Removing again changes nothing.
    await request(http).delete('/v1/staff/branding/logo').set(manager).expect(200);
    await removePhotos(app, [replaced.body.logoUrl]);
  });

  it('keeps the platform branding apart from the municipalities', async () => {
    const before = await demoBranding();
    const set = await request(http)
      .patch('/v1/admin/branding')
      .set(admin)
      .send({ themeColor: '#102030' })
      .expect(200);
    expect(set.body.themeColor).toBe('#102030');

    const logo = await request(http)
      .put('/v1/admin/branding/logo')
      .set(admin)
      .attach('photos', PNG, 'logo.png')
      .expect(200);
    const shown = await request(http).get('/v1/branding').expect(200);
    expect(shown.body.themeColor).toBe('#102030');
    await request(http).get(shown.body.logoUrl).expect(200);
    expect(logo.body.logoUrl).toContain('/v1/media/branding/platform/');

    expect(await demoBranding()).toMatchObject({ themeColor: before?.themeColor ?? null });
    const reset = await request(http).delete('/v1/admin/branding/logo').set(admin).expect(200);
    expect(reset.body.logoUrl).toBeNull();
  });

  it('refuses a colour that is not #rrggbb, a file that is not an image and a large one', async () => {
    for (const themeColor of ['green', '#12345', '#12345g', 7]) {
      const refused = await request(http)
        .patch('/v1/staff/branding')
        .set(manager)
        .send({ themeColor })
        .expect(400);
      expect(refused.body.error.code).toBe('VALIDATION_FAILED');
    }
    const script = await request(http)
      .put('/v1/staff/branding/logo')
      .set(manager)
      .attach('photos', Buffer.from('<svg onload="alert(1)"/>'), 'logo.svg')
      .expect(415);
    expect(script.body.error.code).toBe('UNSUPPORTED_FILE_TYPE');

    const large = await request(http)
      .put('/v1/staff/branding/logo')
      .set(manager)
      .attach('photos', Buffer.concat([PNG, Buffer.alloc(LOGO_MAX_BYTES)]), 'logo.png')
      .expect(413);
    expect(large.body.error.details.maxBytes).toBe(LOGO_MAX_BYTES);

    await request(http).put('/v1/staff/branding/logo').set(manager).expect(400);
  });

  it('lets only a manager change a municipality, and only the admin change the platform', async () => {
    const viewer = await bearer(SEEDED.viewer);
    const officer = await bearer(SEEDED.roads);
    const body = { themeColor: '#000000' };
    for (const caller of [viewer, officer, admin]) {
      await request(http).patch('/v1/staff/branding').set(caller).send(body).expect(403);
      await request(http).delete('/v1/staff/branding/logo').set(caller).expect(403);
    }
    for (const caller of [viewer, officer, manager]) {
      await request(http).patch('/v1/admin/branding').set(caller).send(body).expect(403);
      await request(http).delete('/v1/admin/branding/logo').set(caller).expect(403);
    }
    await request(http).patch('/v1/staff/branding').send(body).expect(401);
    await request(http).put('/v1/admin/branding/logo').attach('photos', PNG, 'l.png').expect(401);
  });
});
