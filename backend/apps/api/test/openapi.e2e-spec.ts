import 'reflect-metadata';
import type { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import type { OpenAPIObject } from '@nestjs/swagger';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { AppModule } from '../src/app.module.js';
import { configureApp } from '../src/app.setup.js';
import {
  DOCS_LIGHT_MODE_SCRIPT_PATH,
  DOCS_PATH,
  buildOpenApiDocument,
  setupOpenApi,
} from '../src/common/docs/openapi.js';
import { ENV, type Env } from '../src/config/env.js';

interface Operation {
  summary?: string;
  description?: string;
  parameters?: { name: string; required?: boolean; schema?: Record<string, unknown> }[];
  responses: Record<string, { description?: string; content?: Record<string, unknown> }>;
}

// The API docs are the contract with the frontend. These tests fail when an endpoint
// is added without complete documentation.
describe('OpenAPI documentation (e2e)', () => {
  let app: INestApplication;
  let document: OpenAPIObject;
  let operations: { id: string; operation: Operation }[];

  beforeAll(async () => {
    const moduleRef = await Test.createTestingModule({ imports: [AppModule] }).compile();
    app = moduleRef.createNestApplication();
    configureApp(app, app.get<Env>(ENV));
    setupOpenApi(app);
    await app.init();

    document = buildOpenApiDocument(app);
    operations = Object.entries(document.paths).flatMap(([path, methods]) =>
      Object.entries(methods as Record<string, Operation>).map(([method, operation]) => ({
        id: `${method.toUpperCase()} ${path}`,
        operation,
      })),
    );
  });

  afterAll(async () => {
    await app.close();
  });

  it('opens the docs page in light mode whatever the browser theme', async () => {
    const page = await request(app.getHttpServer()).get(`/${DOCS_PATH}`).redirects(1).expect(200);
    expect(page.text).toContain(`<script src='${DOCS_LIGHT_MODE_SCRIPT_PATH}'></script>`);

    const script = await request(app.getHttpServer()).get(DOCS_LIGHT_MODE_SCRIPT_PATH).expect(200);
    expect(script.headers['content-type']).toContain('javascript');
    expect(script.text).toContain('prefers-color-scheme');
  });

  it('covers every route', () => {
    expect(operations.map(({ id }) => id).sort()).toEqual([
      'DELETE /v1/admin/branding/logo',
      'DELETE /v1/issues/{issueId}/support',
      'DELETE /v1/staff/areas/{areaId}',
      'DELETE /v1/staff/branding/logo',
      'GET /v1/admin/municipalities',
      'GET /v1/admin/overview',
      'GET /v1/admin/reports/unassigned',
      'GET /v1/auth/me',
      'GET /v1/branding',
      'GET /v1/devices/me/report-quota',
      'GET /v1/geo/resolve',
      'GET /v1/health',
      'GET /v1/health/ready',
      'GET /v1/issues',
      'GET /v1/issues/stats',
      'GET /v1/issues/{issueId}',
      'GET /v1/map/issues',
      'GET /v1/map/nearby',
      'GET /v1/media/{path}',
      'GET /v1/metrics',
      'GET /v1/municipalities',
      'GET /v1/municipalities/{municipalityId}/areas',
      'GET /v1/reports/mine',
      'GET /v1/staff/areas',
      'GET /v1/staff/audit-log',
      'GET /v1/staff/dashboard/summary',
      'GET /v1/staff/digests',
      'GET /v1/staff/field-roles',
      'GET /v1/staff/issues',
      'GET /v1/staff/issues/{issueId}',
      'GET /v1/staff/members',
      'PATCH /v1/admin/branding',
      'PATCH /v1/admin/municipalities/{municipalityId}',
      'PATCH /v1/staff/areas/{areaId}',
      'PATCH /v1/staff/branding',
      'PATCH /v1/staff/field-roles/{fieldRoleId}',
      'PATCH /v1/staff/issues/{issueId}/assignment',
      'PATCH /v1/staff/issues/{issueId}/classification',
      'PATCH /v1/staff/issues/{issueId}/texts',
      'PATCH /v1/staff/members/{accountId}',
      'POST /v1/admin/accounts/{accountId}/setup-link',
      'POST /v1/admin/municipalities',
      'POST /v1/admin/municipalities/{municipalityId}/managers',
      'POST /v1/auth/password',
      'POST /v1/auth/refresh',
      'POST /v1/auth/setup-password',
      'POST /v1/auth/sign-in',
      'POST /v1/auth/sign-out',
      'POST /v1/devices',
      'POST /v1/followers/confirm',
      'POST /v1/followers/unsubscribe',
      'POST /v1/issues/{issueId}/followers',
      'POST /v1/issues/{issueId}/still-there',
      'POST /v1/issues/{issueId}/support',
      'POST /v1/reports',
      'POST /v1/reports/category-suggestion',
      'POST /v1/staff/areas',
      'POST /v1/staff/field-roles',
      'POST /v1/staff/issues/{issueId}/merge',
      'POST /v1/staff/issues/{issueId}/resolve',
      'POST /v1/staff/issues/{issueId}/status',
      'POST /v1/staff/issues/{issueId}/transfer',
      'POST /v1/staff/members',
      'POST /v1/staff/members/{accountId}/setup-link',
      'PUT /v1/admin/branding/logo',
      'PUT /v1/staff/branding/logo',
    ]);
  });

  it('documents purpose, audience, access, validation and errors on every endpoint', () => {
    for (const { id, operation } of operations) {
      const description = operation.description ?? '';
      for (const section of [
        '**When to use:**',
        '**Used by:**',
        '**Access:**',
        '### Validation',
        '### Errors',
      ]) {
        expect(description, `${id} is missing "${section}"`).toContain(section);
      }
      expect(operation.summary, `${id} has no summary`).toBeTruthy();
      const success =
        operation.responses['200'] ?? operation.responses['201'] ?? operation.responses['202'];
      expect(success?.content, `${id} has no response schema`).toBeDefined();
      expect(operation.responses['500'], `${id} does not document INTERNAL`).toBeDefined();
    }
  });

  it('lists each validation rule of an endpoint with the code it fails with', () => {
    const resolve = operations.find(({ id }) => id === 'GET /v1/geo/resolve')?.operation;
    const description = resolve?.description ?? '';

    expect(description).toContain('| `lat` | query | yes |');
    expect(description).toContain('required → `REQUIRED`');
    expect(description).toContain('min -90 → `TOO_SMALL`');
    expect(description).toContain('max 90 → `TOO_BIG`');
    expect(description).toContain('max 180 → `TOO_BIG`');
    expect(resolve?.parameters).toContainEqual(
      expect.objectContaining({
        name: 'lat',
        required: true,
        schema: expect.objectContaining({ type: 'number', minimum: -90, maximum: 90 }),
      }),
    );
    expect(resolve?.responses['400']?.description).toContain('VALIDATION_FAILED');
  });

  it('describes requests as they are sent, so a generated client is right', () => {
    const list = operations.find(({ id }) => id === 'GET /v1/staff/issues')?.operation;
    const parameter = (name: string) =>
      list?.parameters?.find((entry) => (entry as { name: string }).name === name);

    // A default, or a value the server converts, does not make a field required.
    for (const name of ['cursor', 'limit', 'sort', 'search', 'assignedToMe']) {
      expect(parameter(name), name).toMatchObject({ required: false });
    }
    expect(parameter('cursor')).toMatchObject({ schema: { type: 'string' } });
    expect(parameter('assignedToMe')).toMatchObject({ schema: { enum: ['true', 'false'] } });
    expect(parameter('status')).toMatchObject({
      schema: { type: 'array' },
      style: 'form',
      explode: false,
    });

    for (const { id, operation } of operations) {
      for (const entry of operation.parameters ?? []) {
        const { name, schema } = entry as { name: string; schema?: Record<string, unknown> };
        expect(schema?.type ?? schema?.enum ?? schema?.anyOf, `${id} ${name}`).toBeDefined();
      }
    }
  });

  it('documents the device header and its error on resident routes', () => {
    const quota = operations.find(({ id }) => id === 'GET /v1/devices/me/report-quota')?.operation;

    expect(quota?.parameters).toContainEqual(
      expect.objectContaining({ name: 'X-Device-Id', required: true }),
    );
    expect(quota?.responses['401']?.description).toContain('INVALID_DEVICE_ID');
    expect(quota?.description).toContain('Anonymous resident');
  });

  it('explains the shared conventions once, at the top', () => {
    const intro = document.info.description ?? '';

    for (const code of ['RATE_LIMITED', 'INVALID_TRANSITION', 'AT_LEAST_ONE_LANGUAGE', 'TOO_BIG']) {
      expect(intro).toContain(`\`${code}\``);
    }
    expect(intro).toContain('## Languages');
    expect(intro).toContain('## Who can call what');
  });

  it('serves the Swagger page and the machine-readable spec', async () => {
    await request(app.getHttpServer()).get('/v1/docs').expect(200).expect('content-type', /html/);

    const spec = await request(app.getHttpServer()).get('/v1/docs-json').expect(200);
    expect(spec.body.paths['/v1/geo/resolve']).toBeDefined();
  });
});
