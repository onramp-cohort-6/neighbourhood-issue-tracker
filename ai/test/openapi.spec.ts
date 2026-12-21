import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { AI_ENDPOINTS } from '@nit/shared';
import { describe, expect, it } from 'vitest';
import { KeywordCategorySuggester } from '../src/adapters/category-suggesters.js';
import { NoModelResolutionVerifier } from '../src/adapters/model-resolution-verifier.js';
import { RuleDuplicateMatcher } from '../src/adapters/rule-duplicate-matcher.js';
import { StubEngine } from '../src/adapters/stub-engine.js';
import { TemplateDigestWriter } from '../src/adapters/template-digest-writer.js';
import { buildApp } from '../src/app.js';
import { parseEnv } from '../src/config/env.js';
import { ERROR_STATUS } from '../src/http/errors.js';
import { buildOpenApi } from '../src/http/openapi.js';
import { contractRoutes } from '../src/routes/contract-routes.js';
import { FEATURE_ENDPOINTS, featureRoutes } from '../src/routes/feature-routes.js';

/**
 * The description of the service (ai/openapi.json) against the service itself.
 */

const AI_ROOT = join(import.meta.dirname, '..');
const read = async (file: string) =>
  JSON.parse(await readFile(join(AI_ROOT, file), 'utf8')) as Record<string, unknown>;

type Responses = Record<string, { description: string }>;
type Document = ReturnType<typeof buildOpenApi>;
const post = (document: Document, path: string) =>
  (document.paths[path] as { post: { responses: Responses; tags: string[]; description: string } })
    .post;

const document = buildOpenApi('0.0.0-test');
const CONTRACT = Object.values(AI_ENDPOINTS) as string[];
const FEATURES = Object.values(FEATURE_ENDPOINTS) as string[];

describe('the OpenAPI description', () => {
  it('is the file in the repository: run `pnpm openapi` after changing a schema', async () => {
    const { version } = (await read('package.json')) as { version: string };
    expect(await read('openapi.json')).toEqual(JSON.parse(JSON.stringify(buildOpenApi(version))));
  });

  it('describes every endpoint of the service and no other', () => {
    expect(Object.keys(document.paths).sort()).toEqual(
      ['/health', ...CONTRACT, ...FEATURES].sort(),
    );
  });

  it('names only endpoints that exist, behind the token, when everything is switched on', async () => {
    const env = parseEnv({ CIVIC_AI_TOKEN: 'openapi-spec-token-0123456789', LOG_LEVEL: 'silent' });
    const app = buildApp(env, {
      contractRoutes: contractRoutes(new StubEngine()),
      featureRoutes: featureRoutes({
        digest: new TemplateDigestWriter(),
        duplicates: new RuleDuplicateMatcher(),
        resolutions: new NoModelResolutionVerifier(),
        suggestions: new KeywordCategorySuggester(),
      }),
    });
    for (const path of [...CONTRACT, ...FEATURES]) {
      const answer = await app.inject({ method: 'POST', url: path, payload: {} });
      expect(answer.statusCode, path).toBe(401);
    }
    expect((await app.inject({ method: 'GET', url: '/health' })).statusCode).toBe(200);
  });

  it('says of each endpoint beyond contract v1 that it is behind a switch and may answer 404', () => {
    for (const path of FEATURES) {
      const operation = post(document, path);
      expect(operation.tags).toEqual(['Beyond contract v1']);
      expect(operation.description).toMatch(/exists only when FEATURE_[A-Z_]+=true/);
      expect(operation.responses['404']?.description).toContain('NOT_FOUND');
    }
    for (const path of CONTRACT) {
      const operation = post(document, path);
      expect(operation.tags).toEqual(['Contract v1']);
      expect(operation.responses['404']).toBeUndefined();
    }
  });

  it('gives every error code the status the service answers it with', () => {
    for (const path of [...CONTRACT, ...FEATURES]) {
      for (const [status, { description }] of Object.entries(post(document, path).responses)) {
        if (status === '200') continue;
        const codes = description.match(/\b[A-Z][A-Z_]{3,}(?=:)/g) ?? [];
        expect(codes.length, `${path} ${status}`).toBeGreaterThan(0);
        for (const code of codes) {
          expect(ERROR_STATUS[code as keyof typeof ERROR_STATUS], `${path} ${code}`).toBe(
            Number(status),
          );
        }
      }
    }
    // Only the analysis refuses a request for its photos; the comparisons answer instead.
    expect(post(document, AI_ENDPOINTS.analyzeReport).responses['422']).toBeDefined();
    expect(post(document, FEATURE_ENDPOINTS.matchDuplicate).responses['422']).toBeUndefined();
  });

  it('points only at schemas it contains', () => {
    const text = JSON.stringify(document);
    const referenced = new Set(
      [...text.matchAll(/"#\/components\/schemas\/([A-Za-z]+)"/g)].map((match) => match[1]),
    );
    expect([...referenced].sort()).toEqual(Object.keys(document.components.schemas).sort());
  });

  it('takes the request and answer of an endpoint from the schemas the route checks with', () => {
    const { schemas } = document.components;
    expect(schemas.MatchDuplicateResponse).toMatchObject({
      properties: { verdict: { enum: ['same', 'different', 'unsure'] } },
      required: ['verdict', 'issueId', 'confidence'],
    });
    expect(schemas.VerifyResolutionRequest).toMatchObject({
      required: ['category', 'title', 'beforePhotoUrls', 'afterPhotoUrls'],
    });
    expect(schemas.AnalyzeReportRequest).toMatchObject({
      properties: { photoUrls: { type: 'array', minItems: 1 } },
    });
    // An answer may carry fields a caller does not know: nothing forbids them.
    expect(schemas.AnalyzeReportResponse).not.toHaveProperty('additionalProperties');
    // The optional fields of an analysis are all optional.
    expect(schemas.AnalyzeReportExtras).not.toHaveProperty('required');
  });

  it('asks for the token everywhere but on /health', () => {
    expect(document.security).toEqual([{ workerToken: [] }]);
    expect((document.paths['/health'] as { get: { security: unknown[] } }).get.security).toEqual(
      [],
    );
  });
});
