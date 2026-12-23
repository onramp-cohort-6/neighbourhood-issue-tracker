import 'reflect-metadata';
import type { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import request from 'supertest';
import { AppModule } from '../../src/app.module.js';
import { configureApp } from '../../src/app.setup.js';
import { ENV, type Env } from '../../src/config/env.js';
import { PhotoStorage } from '../../src/infra/storage/photo-storage.js';

/** The whole API with the production HTTP pipeline, on the docker-compose services. */
export async function startApp(): Promise<INestApplication> {
  const moduleRef = await Test.createTestingModule({ imports: [AppModule] }).compile();
  const app = moduleRef.createNestApplication();
  configureApp(app, app.get<Env>(ENV));
  await app.init();
  return app;
}

/** Staff accounts created by `pnpm db:seed`. */
export const SEEDED = {
  admin: 'admin@demo.test',
  manager: 'manager@demo.test',
  viewer: 'viewer@demo.test',
  roads: 'roads@demo.test',
  lighting: 'lighting@demo.test',
  sanitation: 'sanitation@demo.test',
} as const;

export function seedPassword(): string {
  const password = process.env.SEED_STAFF_PASSWORD;
  if (!password) throw new Error('SEED_STAFF_PASSWORD is not set (copy .env.example to .env)');
  return password;
}

/** Signs a seeded account in and returns its tokens and profile. */
export async function signIn(app: INestApplication, email: string) {
  const response = await request(app.getHttpServer())
    .post('/v1/auth/sign-in')
    .send({ email, password: seedPassword() })
    .expect(200);
  return response.body as {
    accessToken: string;
    refreshToken: string;
    staff: { id: string; role: string; municipalityId: string | null };
  };
}

/** Deletes, from the bucket, the photos behind signed links the API returned. */
export async function removePhotos(app: INestApplication, urls: readonly string[]): Promise<void> {
  const paths = urls.map((url) =>
    new URL(url, 'http://api').pathname.replace(/^\/v1\/media\//, ''),
  );
  await app.get(PhotoStorage).remove(paths);
}
