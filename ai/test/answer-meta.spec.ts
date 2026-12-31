import {
  AI_ENDPOINTS,
  AI_OPTIONAL_ENDPOINTS,
  analyzeReportResponseSchema,
  answerMetaSchema,
  matchDuplicateResponseSchema,
  matchFieldRoleResponseSchema,
  summarizeDigestResponseSchema,
  translateResponseSchema,
  verifyResolutionResponseSchema,
} from '@nit/shared';
import { describe, expect, it } from 'vitest';
import { ConcurrencyLimit } from '../src/adapters/concurrency-limit.js';
import { ModelDigestWriter } from '../src/adapters/model-digest-writer.js';
import { ModelDuplicateMatcher } from '../src/adapters/model-duplicate-matcher.js';
import { ModelEngine } from '../src/adapters/model-engine.js';
import {
  ModelResolutionVerifier,
  NoModelResolutionVerifier,
} from '../src/adapters/model-resolution-verifier.js';
import type { PhotoLoader } from '../src/adapters/photo-loader.js';
import { RuleDuplicateMatcher } from '../src/adapters/rule-duplicate-matcher.js';
import { StubEngine } from '../src/adapters/stub-engine.js';
import { TemplateDigestWriter } from '../src/adapters/template-digest-writer.js';
import { buildApp } from '../src/app.js';
import { parseEnv } from '../src/config/env.js';
import { PhotoError } from '../src/media/photo-error.js';
import { ProviderError } from '../src/ports/llm-provider.js';
import { MATCH_DUPLICATE_VERSION } from '../src/prompts/match-duplicate.v1.js';
import { MATCH_FIELD_ROLE_VERSION } from '../src/prompts/match-field-role.v1.js';
import { SUMMARIZE_DIGEST_VERSION } from '../src/prompts/summarize-digest.v1.js';
import { TRANSLATE_VERSION } from '../src/prompts/translate.v1.js';
import { VERIFY_RESOLUTION_VERSION } from '../src/prompts/verify-resolution.v1.js';
import { contractRoutes } from '../src/routes/contract-routes.js';
import { featureRoutes } from '../src/routes/feature-routes.js';
import { FakeLlm } from './support/fake-llm.js';

/**
 * WHAT PRODUCED AN ANSWER
 *
 * Every answer a model may have made says which model and which prompt version made
 * it, and an answer a rule made says that no model was asked. Seen over HTTP, as the
 * worker reads it, with only the model and the download of photos replaced.
 */

const TOKEN = 'answer-meta-spec-token-0123456789';
const env = parseEnv({ CIVIC_AI_TOKEN: TOKEN, LOG_LEVEL: 'silent' });

const usable: PhotoLoader = async (urls) => urls.map((url) => Buffer.from(url));
const unusable: PhotoLoader = async () => {
  throw new PhotoError('not_an_image', 'no photo could be used');
};

function withModel(answers: unknown[], loadPhotos: PhotoLoader = usable) {
  const llm = new FakeLlm(answers);
  const work = { llm, deadlineMs: 17_000, maxOutputTokens: 2000, limit: new ConcurrencyLimit(8) };
  const app = buildApp(env, {
    contractRoutes: contractRoutes(new ModelEngine({ ...work, loadPhotos })),
    featureRoutes: featureRoutes({
      digest: new ModelDigestWriter(work),
      duplicates: new ModelDuplicateMatcher({ ...work, loadPhotos }),
      resolutions: new ModelResolutionVerifier({ ...work, loadPhotos }),
    }),
  });
  return { app, llm };
}

function withoutModel() {
  return buildApp(env, {
    contractRoutes: contractRoutes(new StubEngine()),
    featureRoutes: featureRoutes({
      digest: new TemplateDigestWriter(),
      duplicates: new RuleDuplicateMatcher(),
      resolutions: new NoModelResolutionVerifier(),
    }),
  });
}

async function metaOf(
  app: ReturnType<typeof buildApp>,
  url: string,
  payload: object,
  schema: { parse(answer: unknown): { meta?: unknown } },
) {
  const answer = await app.inject({
    method: 'POST',
    url,
    headers: { authorization: `Bearer ${TOKEN}`, 'x-contract-version': '1' },
    payload,
  });
  expect(answer.statusCode, answer.body).toBe(200);
  // As the worker reads it: with the contract's own schema.
  const { meta } = schema.parse(answer.json());
  expect(answerMetaSchema.safeParse(meta).success, JSON.stringify(meta)).toBe(true);
  return meta;
}

const madeBy = (promptVersion: string) => ({
  model: 'fake/model',
  promptVersion,
  latencyMs: expect.any(Number),
});
const BY_RULE = { model: null, promptVersion: null, latencyMs: expect.any(Number) };

const photo = (name: string) => `https://api.test/v1/media/reports/${name}.jpg`;
const title = { en: 'Deep pothole by the bakery' };

const team = (id: string, categories: string[]) => ({
  id,
  name: { en: id },
  description: { en: 'A field team' },
  categories,
});
const issue = { category: 'pothole', title, description: null };
const twoTeams = { issue, roles: [team('rol_a', ['pothole']), team('rol_b', ['pothole'])] };
const oneTeam = { issue, roles: [team('rol_a', ['pothole']), team('rol_b', ['streetlight'])] };

const translation = { text: 'Deep pothole', from: 'en', to: ['ar', 'fr'] };
const translated = { detectedLanguage: 'en', en: 'Deep pothole', ar: 'حفرة عميقة', fr: 'Trou' };

const candidate = {
  issueId: 'iss_1',
  category: 'pothole',
  title,
  photoUrls: [photo('old')],
  distanceMeters: 20,
  ageHours: 30,
  similarity: 0.7,
};
const report = { category: 'pothole', title, photoUrls: [photo('new')] };
const compared = { evidence: 'The same awning.', verdict: 'same', confidence: 0.9 };

const fix = {
  category: 'pothole',
  title,
  beforePhotoUrls: [photo('before')],
  afterPhotoUrls: [photo('after')],
};
const checked = { evidence: 'The hole is filled.', verdict: 'resolved', confidence: 0.9 };

const week = {
  municipalityId: 'mun_demo',
  period: { from: '2026-12-14', to: '2026-12-20' },
  totals: { reported: 42, resolved: 30, open: 57, overdue: 0 },
  previous: null,
  medianHoursToResolve: null,
  byCategory: [],
  overdueIssues: [],
  hotspots: [],
};
const quietWeek = { ...week, totals: { reported: 0, resolved: 0, open: 0, overdue: 0 } };
const text = {
  en: 'Residents sent 42 reports.',
  ar: 'أرسل السكان 42 بلاغاً.',
  fr: '42 signalements.',
};
const digest = { headline: text, summary: text, highlights: [] };

const analysis = {
  reportId: 'rep_1',
  municipalityId: 'mun_demo',
  description: 'A deep pothole',
  locale: 'en',
  photoUrls: [photo('new')],
  location: { lat: 33.98, lng: 35.63 },
};

describe('an answer a model made', () => {
  it('names the model and the prompt version when it chose between teams', async () => {
    const { app } = withModel([{ team: 'T2' }]);
    const meta = await metaOf(
      app,
      AI_ENDPOINTS.matchFieldRole,
      twoTeams,
      matchFieldRoleResponseSchema,
    );
    expect(meta).toEqual(madeBy(MATCH_FIELD_ROLE_VERSION));
  });

  it('names them when it translated', async () => {
    const { app } = withModel([translated]);
    const meta = await metaOf(app, AI_ENDPOINTS.translate, translation, translateResponseSchema);
    expect(meta).toEqual(madeBy(TRANSLATE_VERSION));
  });

  it('names them when it compared the photos of two reports', async () => {
    const { app } = withModel([compared]);
    const meta = await metaOf(
      app,
      AI_OPTIONAL_ENDPOINTS.matchDuplicate,
      { report, candidates: [candidate] },
      matchDuplicateResponseSchema,
    );
    expect(meta).toEqual(madeBy(MATCH_DUPLICATE_VERSION));
  });

  it('names them when it looked at the photos of a fix', async () => {
    const { app } = withModel([checked]);
    const meta = await metaOf(
      app,
      AI_OPTIONAL_ENDPOINTS.verifyResolution,
      fix,
      verifyResolutionResponseSchema,
    );
    expect(meta).toEqual(madeBy(VERIFY_RESOLUTION_VERSION));
  });

  it('names them when it wrote the digest', async () => {
    const { app } = withModel([digest]);
    const meta = await metaOf(
      app,
      AI_OPTIONAL_ENDPOINTS.summarizeDigest,
      week,
      summarizeDigestResponseSchema,
    );
    expect(meta).toEqual(madeBy(SUMMARIZE_DIGEST_VERSION));
  });

  it('says how long the service took, the wait for the model included', async () => {
    const llm = new FakeLlm([translated], { delayMs: 40 });
    const work = { llm, deadlineMs: 17_000, maxOutputTokens: 2000, limit: new ConcurrencyLimit(8) };
    const app = buildApp(env, {
      contractRoutes: contractRoutes(new ModelEngine({ ...work, loadPhotos: usable })),
    });
    const meta = await metaOf(app, AI_ENDPOINTS.translate, translation, translateResponseSchema);
    expect((meta as { latencyMs: number }).latencyMs).toBeGreaterThanOrEqual(40);
  });
});

describe('an answer a rule made, in a service that has a model', () => {
  it('says so when one team alone lists the category', async () => {
    const { app, llm } = withModel([]);
    const meta = await metaOf(
      app,
      AI_ENDPOINTS.matchFieldRole,
      oneTeam,
      matchFieldRoleResponseSchema,
    );
    expect(meta).toEqual(BY_RULE);
    expect(llm.requests).toHaveLength(0);
  });

  it('says so when the model failed and a team that lists the category was taken', async () => {
    const { app } = withModel([new ProviderError('unavailable')]);
    const meta = await metaOf(
      app,
      AI_ENDPOINTS.matchFieldRole,
      twoTeams,
      matchFieldRoleResponseSchema,
    );
    expect(meta).toEqual(BY_RULE);
  });

  it('says so when there was nothing to translate into', async () => {
    const { app } = withModel([]);
    const meta = await metaOf(
      app,
      AI_ENDPOINTS.translate,
      { ...translation, to: ['de'] },
      translateResponseSchema,
    );
    expect(meta).toEqual(BY_RULE);
  });

  it('says so when no open issue was near enough to compare', async () => {
    const { app } = withModel([]);
    const meta = await metaOf(
      app,
      AI_OPTIONAL_ENDPOINTS.matchDuplicate,
      { report, candidates: [] },
      matchDuplicateResponseSchema,
    );
    expect(meta).toEqual(BY_RULE);
  });

  it('says so when the photos could not be used, for a duplicate and for a fix', async () => {
    const { app, llm } = withModel([], unusable);
    expect(
      await metaOf(
        app,
        AI_OPTIONAL_ENDPOINTS.matchDuplicate,
        { report, candidates: [candidate] },
        matchDuplicateResponseSchema,
      ),
    ).toEqual(BY_RULE);
    expect(
      await metaOf(
        app,
        AI_OPTIONAL_ENDPOINTS.verifyResolution,
        fix,
        verifyResolutionResponseSchema,
      ),
    ).toEqual(BY_RULE);
    expect(llm.requests).toHaveLength(0);
  });

  it('says so for the fixed text of a week in which nothing happened', async () => {
    const { app } = withModel([]);
    const meta = await metaOf(
      app,
      AI_OPTIONAL_ENDPOINTS.summarizeDigest,
      quietWeek,
      summarizeDigestResponseSchema,
    );
    expect(meta).toEqual(BY_RULE);
  });
});

describe('a service without a model', () => {
  const app = withoutModel();
  const ANSWERS: [string, object, { parse(answer: unknown): { meta?: unknown } }][] = [
    [AI_ENDPOINTS.analyzeReport, analysis, analyzeReportResponseSchema],
    [AI_ENDPOINTS.matchFieldRole, twoTeams, matchFieldRoleResponseSchema],
    [AI_ENDPOINTS.translate, translation, translateResponseSchema],
    [
      AI_OPTIONAL_ENDPOINTS.matchDuplicate,
      { report, candidates: [candidate] },
      matchDuplicateResponseSchema,
    ],
    [AI_OPTIONAL_ENDPOINTS.verifyResolution, fix, verifyResolutionResponseSchema],
    [AI_OPTIONAL_ENDPOINTS.summarizeDigest, week, summarizeDigestResponseSchema],
  ];

  it.each(ANSWERS)('%s says that no model was asked', async (url, payload, schema) => {
    expect(await metaOf(app, url, payload, schema)).toEqual(BY_RULE);
  });
});
