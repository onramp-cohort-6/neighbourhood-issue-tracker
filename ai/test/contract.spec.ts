import {
  AI_ENDPOINTS,
  analyzeReportResponseSchema,
  matchFieldRoleResponseSchema,
  translateResponseSchema,
} from '@nit/shared';
import type { FastifyInstance } from 'fastify';
import { afterEach, describe, expect, it } from 'vitest';
import { StubEngine } from '../src/adapters/stub-engine.js';
import { buildApp } from '../src/app.js';
import { parseEnv } from '../src/config/env.js';
import type { CivicEngine } from '../src/ports/civic-engine.js';
import { contractRoutes } from '../src/routes/contract-routes.js';
import { answerOf } from './support/answer-of.js';

const TOKEN = 'test-token-0123456789abcdef';
const OK_HEADERS = { authorization: `Bearer ${TOKEN}`, 'x-contract-version': '1' };

let app: FastifyInstance | undefined;

function start(engine: CivicEngine = new StubEngine()): FastifyInstance {
  const env = parseEnv({ CIVIC_AI_TOKEN: TOKEN, NODE_ENV: 'test', LOG_LEVEL: 'silent' });
  app = buildApp(env, { contractRoutes: contractRoutes(engine) });
  return app;
}

function post(url: string, payload: unknown, engine?: CivicEngine) {
  return start(engine).inject({
    method: 'POST',
    url,
    headers: OK_HEADERS,
    payload: payload as object,
  });
}

afterEach(async () => {
  await app?.close();
  app = undefined;
});

/** What the worker sends for one report (backend/docs/ai-contract.md). */
const report = {
  reportId: 'rep_01jf3k8q2m7x9v4t6r1p0s5n8b',
  municipalityId: 'mun_demo',
  description: 'حفرة كبيرة قدام المدرسة',
  locale: 'ar',
  photoUrls: ['https://api.example.test/v1/media/reports/2026/12/abc.jpg?exp=1&sig=x'],
  location: { lat: 33.981, lng: 35.634 },
};

const roads = {
  id: 'rol_roads',
  name: { en: 'Roads', ar: 'الطرقات' },
  description: { en: 'Potholes, road damage, sidewalks' },
  categories: ['pothole', 'road_damage', 'sidewalk'],
};
const lighting = {
  id: 'rol_lighting',
  name: { en: 'Lighting' },
  description: { en: 'Street lights' },
  categories: ['streetlight'],
};

describe(`POST ${AI_ENDPOINTS.analyzeReport}`, () => {
  it('answers a report in the shape the backend accepts', async () => {
    const response = await post(AI_ENDPOINTS.analyzeReport, report);
    expect(response.statusCode).toBe(200);
    const answer = analyzeReportResponseSchema.parse(response.json());
    expect(answer).toMatchObject({
      valid: true,
      category: 'pothole',
      description: { ar: report.description },
    });
    expect(Object.keys(answer.title)).toEqual(expect.arrayContaining(['en', 'ar', 'fr']));
  });

  it.each([
    ['no description', null],
    ['a description of spaces only', '   '],
  ])('accepts a photo-only report (%s)', async (_case, description) => {
    const response = await post(AI_ENDPOINTS.analyzeReport, { ...report, description });
    expect(response.statusCode).toBe(200);
    const answer = analyzeReportResponseSchema.parse(response.json());
    expect(answer).toMatchObject({ category: 'other', description: null });
    expect(answer.confidence).toBeLessThan(0.5);
  });

  // The worker sends what the service states under 0.9 to a person (its
  // AI_REVIEW_BELOW_CONFIDENCE). A fixed rule that matched is not in doubt.
  it.each([
    ['a keyword it knows', report.description],
    ['an obvious non-report', 'spam'],
  ])(
    'states %s at 0.9 or more, so the stand-in does not flag every issue',
    async (_case, description) => {
      const response = await post(AI_ENDPOINTS.analyzeReport, { ...report, description });
      expect(analyzeReportResponseSchema.parse(response.json()).confidence).toBeGreaterThanOrEqual(
        0.9,
      );
    },
  );

  it('marks an obvious non-report as not valid', async () => {
    const response = await post(AI_ENDPOINTS.analyzeReport, { ...report, description: 'spam' });
    expect(analyzeReportResponseSchema.parse(response.json()).valid).toBe(false);
  });

  it.each([
    ['a language code the backend does not support', { locale: 'xx' }],
    ['a description longer than the backend stores', { description: 'pothole '.repeat(400) }],
  ])('still answers inside the contract for %s', async (_case, change) => {
    const response = await post(AI_ENDPOINTS.analyzeReport, { ...report, ...change });
    expect(response.statusCode).toBe(200);
    expect(analyzeReportResponseSchema.safeParse(response.json()).success).toBe(true);
  });

  it('refuses a request outside the contract and says which fields', async () => {
    const response = await post(AI_ENDPOINTS.analyzeReport, {
      ...report,
      photoUrls: [],
      location: { lat: 'north', lng: 35.6 },
    });
    expect(response.statusCode).toBe(400);
    const { error } = response.json();
    expect(error.code).toBe('VALIDATION_FAILED');
    expect(error.details.fields).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ path: 'photoUrls', code: 'TOO_SMALL' }),
        expect.objectContaining({ path: 'location.lat', code: 'INVALID_TYPE' }),
      ]),
    );
  });

  it('is closed to callers without the token', async () => {
    const response = await start().inject({
      method: 'POST',
      url: AI_ENDPOINTS.analyzeReport,
      headers: { 'x-contract-version': '1' },
      payload: report,
    });
    expect(response.statusCode).toBe(401);
  });
});

describe(`POST ${AI_ENDPOINTS.matchFieldRole}`, () => {
  const issue = { category: 'pothole', title: { en: 'Large pothole' }, description: null };

  it('picks the team that handles the category', async () => {
    const response = await post(AI_ENDPOINTS.matchFieldRole, { issue, roles: [lighting, roads] });
    expect(response.statusCode).toBe(200);
    expect(answerOf(matchFieldRoleResponseSchema.parse(response.json()))).toEqual({
      fieldRoleId: 'rol_roads',
    });
  });

  it.each([
    ['no team handles the category', [lighting]],
    ['the municipality has no team', []],
  ])('answers null when %s', async (_case, roles) => {
    const response = await post(AI_ENDPOINTS.matchFieldRole, { issue, roles });
    expect(response.statusCode).toBe(200);
    expect(answerOf(response.json())).toEqual({ fieldRoleId: null });
  });

  it('refuses a category that is not one of the codes', async () => {
    const response = await post(AI_ENDPOINTS.matchFieldRole, {
      issue: { ...issue, category: 'ufo' },
      roles: [roads],
    });
    expect(response.statusCode).toBe(400);
    expect(response.json().error.details.fields).toEqual([
      expect.objectContaining({ path: 'issue.category', code: 'INVALID_VALUE' }),
    ]);
  });
});

describe(`POST ${AI_ENDPOINTS.translate}`, () => {
  it('leaves out every language it cannot translate, and never echoes the source', async () => {
    const response = await post(AI_ENDPOINTS.translate, {
      text: 'Large pothole',
      from: 'en',
      to: ['ar', 'fr'],
    });
    expect(response.statusCode).toBe(200);
    const answer = translateResponseSchema.parse(response.json());
    expect(Object.values(answer.translations)).not.toContain('Large pothole');
    expect(answerOf(answer)).toEqual({ translations: {} });
  });

  it('refuses a request that asks for no language', async () => {
    const response = await post(AI_ENDPOINTS.translate, { text: 'x', from: 'en', to: [] });
    expect(response.statusCode).toBe(400);
  });
});

describe('an answer outside the contract never leaves the service', () => {
  const good = {
    valid: true,
    category: 'pothole',
    severity: 'low',
    title: { en: 'Pothole' },
    description: null,
    confidence: 0.5,
  } as const;

  function engineAnswering(answer: unknown): CivicEngine {
    const stub = new StubEngine();
    return {
      analyzeReport: async () => answer as Awaited<ReturnType<CivicEngine['analyzeReport']>>,
      matchFieldRole: (request) => stub.matchFieldRole(request),
      translate: () => stub.translate(),
    };
  }

  it.each([
    ['a language the backend does not support', { ...good, title: { en: 'Pothole', xx: 'LEAK' } }],
    ['a category that is not one of the codes', { ...good, category: 'LEAK' }],
    ['a confidence above 1', { ...good, confidence: 7 }],
    ['no title in any language', { ...good, title: {} }],
  ])('refuses %s with 502', async (_case, answer) => {
    const response = await post(AI_ENDPOINTS.analyzeReport, report, engineAnswering(answer));
    expect(response.statusCode).toBe(502);
    expect(response.json().error.code).toBe('BAD_MODEL_OUTPUT');
    expect(response.body).not.toContain('LEAK');
  });

  it('drops fields the contract does not know', async () => {
    const response = await post(
      AI_ENDPOINTS.analyzeReport,
      report,
      engineAnswering({ ...good, internalNote: 'LEAK' }),
    );
    expect(response.statusCode).toBe(200);
    expect(response.json()).toEqual(good);
  });
});
