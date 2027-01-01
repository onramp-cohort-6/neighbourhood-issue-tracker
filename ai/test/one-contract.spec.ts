import { existsSync } from 'node:fs';
import { join } from 'node:path';
import { AI_OPTIONAL_ENDPOINTS } from '@nit/shared';
import { describe, expect, it } from 'vitest';
import { NoModelResolutionVerifier } from '../src/adapters/model-resolution-verifier.js';
import { RuleDuplicateMatcher } from '../src/adapters/rule-duplicate-matcher.js';
import { TemplateDigestWriter } from '../src/adapters/template-digest-writer.js';
import { buildApp } from '../src/app.js';
import { parseEnv } from '../src/config/env.js';
import { FEATURE_ENDPOINTS, featureRoutes } from '../src/routes/feature-routes.js';

/**
 * ONE COPY OF THE CONTRACT
 *
 * The optional endpoints are checked with the schemas of `@nit/shared`, the ones the
 * worker checks an answer with. This service once kept copies of them, and the two
 * differed (a title of 200 characters here, 2 000 there).
 */

const TOKEN = 'one-contract-spec-token-0123456789';
const env = parseEnv({ CIVIC_AI_TOKEN: TOKEN, LOG_LEVEL: 'silent' });

const app = buildApp(env, {
  featureRoutes: featureRoutes({
    digest: new TemplateDigestWriter(),
    duplicates: new RuleDuplicateMatcher(),
    resolutions: new NoModelResolutionVerifier(),
  }),
});
const ask = (url: string, payload: object) =>
  app.inject({
    method: 'POST',
    url,
    headers: { authorization: `Bearer ${TOKEN}`, 'x-contract-version': '1' },
    payload,
  });

const photo = 'https://api.test/v1/media/reports/a.jpg';
/** `xx` is no language of the contract. A copy of the schema used to drop the key in silence. */
const title = { en: 'Deep pothole by the bakery', xx: 'Tiefes Schlagloch' };

const REQUESTS: [string, object, string][] = [
  [
    AI_OPTIONAL_ENDPOINTS.matchDuplicate,
    { report: { category: 'pothole', title, photoUrls: [photo] }, candidates: [] },
    'report.title.xx',
  ],
  [
    AI_OPTIONAL_ENDPOINTS.verifyResolution,
    { category: 'pothole', title, beforePhotoUrls: [photo], afterPhotoUrls: [photo] },
    'title.xx',
  ],
  [
    AI_OPTIONAL_ENDPOINTS.summarizeDigest,
    {
      municipalityId: 'mun_demo',
      period: { from: '2026-12-14', to: '2026-12-20' },
      totals: { reported: 1, resolved: 0, open: 1, overdue: 1 },
      previous: null,
      medianHoursToResolve: null,
      byCategory: [],
      overdueIssues: [
        { refCode: '7K3Q-9XPA', category: 'pothole', severity: 'high', title, daysOpen: 19 },
      ],
      hotspots: [],
    },
    'overdueIssues.0.title.xx',
  ],
];

describe('the optional endpoints and the contract', () => {
  it.each(REQUESTS)(
    '%s refuses what the contract refuses, with its code',
    async (url, payload, path) => {
      const answer = await ask(url, payload);

      expect(answer.statusCode).toBe(400);
      expect(answer.json().error.details.fields).toEqual([
        expect.objectContaining({ path, code: 'UNSUPPORTED_LANGUAGE' }),
      ]);
    },
  );

  it('are at the paths the contract names', () => {
    expect(FEATURE_ENDPOINTS).toBe(AI_OPTIONAL_ENDPOINTS);
  });

  it('have no schema of their own in this service', () => {
    expect(existsSync(join(import.meta.dirname, '..', 'src', 'contract'))).toBe(false);
  });
});
