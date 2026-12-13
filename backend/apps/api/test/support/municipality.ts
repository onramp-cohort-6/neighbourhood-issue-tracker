import type { INestApplication } from '@nestjs/common';
import { TenantDbProvider, databaseNameOf, eq, mainSchema, type MainDbHandle } from '@nit/db';
import request from 'supertest';
import { MAIN_DB_HANDLE } from '../../src/infra/database/database.module.js';

const { account, municipality } = mainSchema;

/** A square of about 1 km around a point, as GeoJSON. */
export function squareAround(lat: number, lng: number) {
  const d = 0.005;
  return {
    type: 'Polygon' as const,
    coordinates: [
      [
        [lng - d, lat - d],
        [lng + d, lat - d],
        [lng + d, lat + d],
        [lng - d, lat + d],
        [lng - d, lat - d],
      ],
    ],
  };
}

export function uniqueSlug(prefix: string): string {
  return `${prefix}-${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`;
}

/**
 * A throwaway municipality created through the admin API, with a manager who has
 * chosen a password and is signed in. Far from the demo municipality, so the two
 * never overlap.
 */
export async function onboardMunicipality(
  app: INestApplication,
  adminToken: string,
  options: { slug?: string; activate?: boolean } = {},
) {
  const http = app.getHttpServer();
  const slug = options.slug ?? uniqueSlug('e2e');
  const center = { lat: 10 + Math.random() * 5, lng: 10 + Math.random() * 5 };
  const admin = { Authorization: `Bearer ${adminToken}` };

  const created = await request(http)
    .post('/v1/admin/municipalities')
    .set(admin)
    .send({ slug, name: { en: `Test ${slug}` }, boundary: squareAround(center.lat, center.lng) })
    .expect(201);
  const id = created.body.id as string;

  const managerEmail = `${slug}-manager@e2e.test`;
  const manager = await request(http)
    .post(`/v1/admin/municipalities/${id}/managers`)
    .set(admin)
    .send({ email: managerEmail, displayName: 'Test Manager' })
    .expect(201);
  const password = `pw-${Math.random().toString(36).slice(2)}-long`;
  const signedIn = await request(http)
    .post('/v1/auth/setup-password')
    .send({ token: manager.body.setupLink.setupToken, password })
    .expect(200);

  if (options.activate ?? true) {
    await request(http)
      .patch(`/v1/admin/municipalities/${id}`)
      .set(admin)
      .send({ status: 'active' })
      .expect(200);
  }
  return {
    id,
    slug,
    center,
    managerId: manager.body.accountId as string,
    managerEmail,
    managerPassword: password,
    managerToken: signedIn.body.accessToken as string,
  };
}

/** Removes a municipality made by `onboardMunicipality`: accounts, registry row, database. */
export async function dropMunicipality(app: INestApplication, id: string, slug: string) {
  const main = app.get<MainDbHandle>(MAIN_DB_HANDLE);
  app.get(TenantDbProvider).evict(id);
  await main.db.delete(account).where(eq(account.municipalityId, id));
  await main.db.delete(municipality).where(eq(municipality.id, id));
  await main.pool.query(`drop database if exists "${databaseNameOf(slug)}" with (force)`);
}
