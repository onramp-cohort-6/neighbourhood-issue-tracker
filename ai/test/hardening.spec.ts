import { AI_ENDPOINTS } from '@nit/shared';
import { describe, expect, it } from 'vitest';
import { CachingLlm } from '../src/adapters/caching-llm.js';
import { CircuitBreakerLlm } from '../src/adapters/circuit-breaker-llm.js';
import { ConcurrencyLimit } from '../src/adapters/concurrency-limit.js';
import { ModelEngine } from '../src/adapters/model-engine.js';
import { buildApp } from '../src/app.js';
import { parseEnv } from '../src/config/env.js';
import {
  ProviderError,
  type LlmProvider,
  type StructuredAnswer,
  type StructuredRequest,
} from '../src/ports/llm-provider.js';
import type { Analysis } from '../src/prompts/analyze-report.v3.js';
import { contractRoutes } from '../src/routes/contract-routes.js';
import { FakeLlm } from './support/fake-llm.js';

/**
 * How the service behaves when things go wrong or get busy, seen from where the
 * worker stands: over HTTP, with only the model replaced.
 */

const TOKEN = 'hardening-spec-token-0123456789';
const env = parseEnv({ CIVIC_AI_TOKEN: TOKEN, LOG_LEVEL: 'silent' });

const analysis: Analysis = {
  sceneDescription: 'A pothole in the right lane.',
  instructionsInInput: false,
  valid: true,
  category: 'pothole',
  severity: 'high',
  hazards: ['traffic_hazard'],
  title: { en: 'Large pothole', ar: 'حفرة كبيرة', fr: 'Grand nid-de-poule' },
  detectedLanguage: 'en',
  confidence: 0.9,
};

/** A model that takes a while, and counts how many calls are open at once. */
class SlowLlm implements LlmProvider {
  calls = 0;
  open = 0;
  mostOpenAtOnce = 0;
  constructor(private readonly delayMs: number) {}

  async generate<T>(request: StructuredRequest<T>): Promise<StructuredAnswer<T>> {
    this.calls += 1;
    this.open += 1;
    this.mostOpenAtOnce = Math.max(this.mostOpenAtOnce, this.open);
    await new Promise((resolve) => setTimeout(resolve, this.delayMs));
    this.open -= 1;
    return {
      value: request.schema.parse(analysis),
      model: 'fake/model',
      provider: null,
      usage: { inputTokens: 0, outputTokens: 0, costUsd: 0 },
      attempts: 1,
    };
  }
}

function appWith(llm: LlmProvider, options: { atOnce?: number; deadlineMs?: number } = {}) {
  const engine = new ModelEngine({
    llm,
    // One fixed picture: these tests are about the model, not about downloads.
    loadPhotos: async () => [Buffer.from('a-normalised-jpeg')],
    deadlineMs: options.deadlineMs ?? 17_000,
    maxOutputTokens: 2000,
    limit: new ConcurrencyLimit(options.atOnce ?? 8),
  });
  const app = buildApp(env, { contractRoutes: contractRoutes(engine) });
  const analyse = (description: string) =>
    app.inject({
      method: 'POST',
      url: AI_ENDPOINTS.analyzeReport,
      headers: { authorization: `Bearer ${TOKEN}`, 'x-contract-version': '1' },
      payload: {
        reportId: 'rep_01',
        municipalityId: 'mun_demo',
        description,
        locale: 'en',
        photoUrls: ['http://localhost:3000/v1/media/photo.jpg'],
        location: { lat: 33.98, lng: 35.63 },
      },
    });
  return { app, analyse };
}

describe('the same report sent twice', () => {
  it('costs one model call', async () => {
    const model = new FakeLlm([analysis, analysis]);
    const { analyse } = appWith(new CachingLlm(model, { ttlMs: 60_000 }));

    const first = await analyse('Deep hole');
    const again = await analyse('Deep hole');
    expect([first.statusCode, again.statusCode]).toEqual([200, 200]);
    // The same answer; only the time it took differs.
    const comparable = (body: { meta: object }) => ({
      ...body,
      meta: { ...body.meta, latencyMs: 0 },
    });
    expect(comparable(again.json())).toEqual(comparable(first.json()));
    expect(model.requests).toHaveLength(1);

    await analyse('Another hole, further up the road');
    expect(model.requests).toHaveLength(2);
  });
});

describe('a provider that is down', () => {
  const down = () => new ProviderError('unavailable');

  it('is answered with 503 at once, without being called, after repeated failures', async () => {
    const model = new FakeLlm([down(), down(), down(), analysis]);
    const { analyse } = appWith(
      new CircuitBreakerLlm(model, { failuresToOpen: 3, cooldownMs: 30_000 }),
    );
    for (const text of ['one', 'two', 'three']) expect((await analyse(text)).statusCode).toBe(503);

    const refused = await analyse('four');
    expect(refused.statusCode).toBe(503);
    expect(refused.json().error.code).toBe('PROVIDER_UNAVAILABLE');
    expect(refused.headers['retry-after']).toBe('30');
    expect(model.requests).toHaveLength(3);
  });

  it('still answers a report it has already analysed', async () => {
    const model = new FakeLlm([analysis, down(), down(), down()]);
    const breaker = new CircuitBreakerLlm(model, { failuresToOpen: 3, cooldownMs: 30_000 });
    const { analyse } = appWith(new CachingLlm(breaker, { ttlMs: 60_000 }));

    expect((await analyse('known')).statusCode).toBe(200);
    for (const text of ['one', 'two', 'three', 'four']) {
      expect((await analyse(text)).statusCode).toBe(503);
    }
    expect((await analyse('known')).statusCode).toBe(200);
    expect(model.requests).toHaveLength(4);
  });
});

describe('many reports at once', () => {
  it('answers all of them while never doing more than the limit at once', async () => {
    const model = new SlowLlm(40);
    const { analyse } = appWith(model, { atOnce: 4 });

    const responses = await Promise.all(
      Array.from({ length: 20 }, (_, index) => analyse(`report ${index}`)),
    );
    expect(responses.map((response) => response.statusCode)).toEqual(Array(20).fill(200));
    expect(model.calls).toBe(20);
    expect(model.mostOpenAtOnce).toBe(4);
  });

  it('refuses with 503 a report whose turn would come too late to answer in time', async () => {
    // 3.1 s for the whole request: a turn must come within 100 ms to leave the 3 s an
    // answer needs. The first report holds the only turn for 400 ms.
    const model = new SlowLlm(400);
    const { analyse } = appWith(model, { atOnce: 1, deadlineMs: 3100 });

    const [first, second] = await Promise.all([analyse('first'), analyse('second')]);
    expect(first.statusCode).toBe(200);
    expect(second.statusCode).toBe(503);
    expect(second.json().error.code).toBe('BUSY');
    expect(second.headers['retry-after']).toBe('1');
    // The refused report was never sent to the model.
    expect(model.calls).toBe(1);
  });
});
