import 'reflect-metadata';
import type { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { TenantDbProvider, TenantNotFoundError, municipalitySchema } from '@nit/db';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { AppModule } from '../src/app.module.js';
import { configureApp } from '../src/app.setup.js';
import { ENV, type Env } from '../src/config/env.js';
import { PhotoStorage } from '../src/infra/storage/photo-storage.js';

// Needs the docker-compose services, migrated and seeded (see README).
describe('API (e2e)', () => {
  let app: INestApplication;

  beforeAll(async () => {
    const moduleRef = await Test.createTestingModule({ imports: [AppModule] }).compile();
    app = moduleRef.createNestApplication();
    configureApp(app, app.get<Env>(ENV));
    await app.init();
  });

  afterAll(async () => {
    await app.close();
  });

  it('GET /v1/health reports liveness', async () => {
    const response = await request(app.getHttpServer()).get('/v1/health').expect(200);

    expect(response.body).toEqual({ status: 'ok' });
    expect(response.headers['x-request-id']).toMatch(/^req_[0-9a-f]{16}$/);
  });

  it('GET /v1/health/ready reaches the main database, Redis and the photo bucket', async () => {
    const response = await request(app.getHttpServer()).get('/v1/health/ready').expect(200);

    expect(response.body).toEqual({
      status: 'ok',
      checks: { mainDb: 'up', redis: 'up', storage: 'up' },
    });
  });

  it('GET /v1/health/ready answers 503 when the photo bucket is unreachable', async () => {
    const storage = app.get(PhotoStorage);
    const ping = vi.spyOn(storage, 'ping').mockRejectedValueOnce(new Error('bucket down'));
    try {
      const response = await request(app.getHttpServer()).get('/v1/health/ready').expect(503);
      expect(response.body).toEqual({
        status: 'degraded',
        checks: { mainDb: 'up', redis: 'up', storage: 'down' },
      });
    } finally {
      ping.mockRestore();
    }
  });

  it('GET /v1/municipalities lists the seeded municipality', async () => {
    const response = await request(app.getHttpServer()).get('/v1/municipalities').expect(200);

    expect(response.body.items).toContainEqual(
      expect.objectContaining({
        id: 'mun_demo',
        slug: 'demo',
        name: { ar: 'بلدية تجريبية', en: 'Demo Municipality' },
      }),
    );
  });

  describe('GET /v1/geo/resolve', () => {
    it('routes a point inside the boundary to its municipality', async () => {
      const response = await request(app.getHttpServer())
        .get('/v1/geo/resolve')
        .query({ lat: 33.98, lng: 35.63 })
        .expect(200);

      expect(response.body.municipality).toMatchObject({ id: 'mun_demo' });
    });

    it('returns null for a point outside every municipality', async () => {
      const response = await request(app.getHttpServer())
        .get('/v1/geo/resolve')
        .query({ lat: 33.5, lng: 35.5 })
        .expect(200);

      expect(response.body).toEqual({ municipality: null });
    });

    it('rejects bad coordinates in the shared error format', async () => {
      const response = await request(app.getHttpServer())
        .get('/v1/geo/resolve')
        .query({ lat: 'north', lng: 35.63 })
        .expect(400);

      expect(response.body.error).toMatchObject({
        code: 'VALIDATION_FAILED',
        details: {
          fields: [{ path: 'lat', code: 'INVALID_TYPE', params: { expected: 'number' } }],
        },
        requestId: response.headers['x-request-id'],
      });
    });
  });

  it('answers unknown routes with NOT_FOUND in the shared error format', async () => {
    const response = await request(app.getHttpServer()).get('/v1/nope').expect(404);

    expect(response.body.error.code).toBe('NOT_FOUND');
    expect(response.body.error.requestId).toBe(response.headers['x-request-id']);
  });

  describe('TenantDbProvider', () => {
    it("connects to the municipality's own database", async () => {
      const db = await app.get(TenantDbProvider).forMunicipality('mun_demo');

      const rows = await db.select().from(municipalitySchema.tenantMeta);

      expect(rows).toContainEqual({ key: 'municipality_id', value: 'mun_demo' });
    });

    it('refuses a municipality that is not registered', async () => {
      await expect(app.get(TenantDbProvider).forMunicipality('mun_nope')).rejects.toBeInstanceOf(
        TenantNotFoundError,
      );
    });
  });
});
