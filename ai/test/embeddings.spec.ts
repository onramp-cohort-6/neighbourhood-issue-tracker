import { AI_ENDPOINTS, analyzeReportResponseSchema } from '@nit/shared';
import { describe, expect, it } from 'vitest';
import { ConcurrencyLimit } from '../src/adapters/concurrency-limit.js';
import { ModelEngine } from '../src/adapters/model-engine.js';
import { buildApp } from '../src/app.js';
import { parseEnv } from '../src/config/env.js';
import { analysisExtrasSchema } from '../src/contract/analysis-extras.js';
import type { Embedder, Embedding } from '../src/ports/embedder.js';
import { ProviderError } from '../src/ports/llm-provider.js';
import type { Analysis } from '../src/prompts/analyze-report.v3.js';
import { contractRoutes } from '../src/routes/contract-routes.js';
import { FakeLlm } from './support/fake-llm.js';

/**
 * The vector an analysis carries for the duplicate search, seen from where the
 * worker stands: over HTTP, with the two models replaced.
 */

const TOKEN = 'embeddings-spec-token-0123456789';
const env = parseEnv({ CIVIC_AI_TOKEN: TOKEN, LOG_LEVEL: 'silent' });
const RESIDENT_TEXT = 'حفرة كبيرة قدام الصيدلية';
const VECTOR = [0.6, -0.8, 0, 0.1];

const analysis: Analysis = {
  sceneDescription: 'A deep pothole in the right lane beside a yellow pharmacy sign.',
  instructionsInInput: false,
  valid: true,
  category: 'road_damage',
  severity: 'high',
  hazards: ['traffic_hazard'],
  title: { en: 'Large pothole', ar: 'حفرة كبيرة', fr: 'Grand nid-de-poule' },
  detectedLanguage: 'ar',
  confidence: 0.9,
};

/** Plays the embedding model: records what it was asked and answers as scripted. */
class FakeEmbedder implements Embedder {
  readonly model = 'vendor/embed-model';
  readonly dimensions = VECTOR.length;
  readonly calls: { text: string; deadline: number; at: number }[] = [];

  constructor(private readonly answer: Embedding | Error = { model: this.model, vector: VECTOR }) {}

  async embed(text: string, deadline: number): Promise<Embedding> {
    this.calls.push({ text, deadline, at: Date.now() });
    if (this.answer instanceof Error) throw this.answer;
    return this.answer;
  }
}

function appWith(answers: Analysis[], embedder?: Embedder) {
  const skipped: string[] = [];
  const engine = new ModelEngine({
    llm: new FakeLlm(answers),
    loadPhotos: async () => [Buffer.from('a-normalised-jpeg')],
    deadlineMs: 17_000,
    maxOutputTokens: 2000,
    limit: new ConcurrencyLimit(8),
    embedder,
    onEmbeddingSkipped: (reason) => skipped.push(reason),
  });
  const app = buildApp(env, { contractRoutes: contractRoutes(engine) });
  const analyse = () =>
    app.inject({
      method: 'POST',
      url: AI_ENDPOINTS.analyzeReport,
      headers: { authorization: `Bearer ${TOKEN}`, 'x-contract-version': '1' },
      payload: {
        reportId: 'rep_01',
        municipalityId: 'mun_demo',
        description: RESIDENT_TEXT,
        locale: 'ar',
        photoUrls: ['http://localhost:3000/v1/media/photo.jpg'],
        location: { lat: 33.98, lng: 35.63 },
      },
    });
  return { analyse, skipped };
}

describe('the analysis of a real issue, with an embedding model configured', () => {
  it('carries the vector, its length and the model that made it', async () => {
    const { analyse } = appWith([analysis], new FakeEmbedder());
    const answer = await analyse();

    expect(answer.statusCode).toBe(200);
    expect(answer.json().embedding).toEqual({
      model: 'vendor/embed-model',
      dimensions: 4,
      vector: VECTOR,
    });
    // The fields of contract v1 are untouched by it.
    expect(analyzeReportResponseSchema.safeParse(answer.json()).success).toBe(true);
  });

  it('embeds what the photos show, the category in words and the resident’s text', async () => {
    const embedder = new FakeEmbedder();
    await appWith([analysis], embedder).analyse();

    expect(embedder.calls).toHaveLength(1);
    expect(embedder.calls[0]?.text).toBe(
      `A deep pothole in the right lane beside a yellow pharmacy sign.\nCategory: road damage\nReported as: ${RESIDENT_TEXT}`,
    );
  });

  it('gives the embedding model three seconds at most', async () => {
    const embedder = new FakeEmbedder();
    await appWith([analysis], embedder).analyse();

    const [call] = embedder.calls as [FakeEmbedder['calls'][number]];
    expect(call.deadline - call.at).toBeLessThanOrEqual(3000);
    expect(call.deadline - call.at).toBeGreaterThan(2000);
  });
});

describe('the vector as a field of the answer', () => {
  const embedding = { model: 'vendor/embed-model', dimensions: 4, vector: VECTOR };

  it('is accepted when it has the length it states', () => {
    expect(analysisExtrasSchema.safeParse({ embedding }).success).toBe(true);
  });

  it('is refused when it has another length than it states', () => {
    const short = { ...embedding, vector: [0.6, -0.8] };
    expect(analysisExtrasSchema.safeParse({ embedding: short }).success).toBe(false);
  });
});

describe('an analysis that gets no vector', () => {
  it('is still answered when the embedding model fails, and the reason is reported', async () => {
    const { analyse, skipped } = appWith(
      [analysis],
      new FakeEmbedder(new ProviderError('timeout')),
    );
    const answer = await analyse();

    expect(answer.statusCode).toBe(200);
    expect(answer.json()).not.toHaveProperty('embedding');
    // The rest of the answer is whole, the other new fields included.
    expect(answer.json()).toMatchObject({ category: 'road_damage', hazards: ['traffic_hazard'] });
    expect(skipped).toEqual(['timeout']);
  });

  it('is still answered when the embedding model breaks in an unexpected way', async () => {
    const { analyse, skipped } = appWith([analysis], new FakeEmbedder(new Error('boom')));
    expect((await analyse()).statusCode).toBe(200);
    expect(skipped).toEqual(['unexpected']);
  });

  it('is the analysis of a report that is not a civic issue: nothing is embedded', async () => {
    const embedder = new FakeEmbedder();
    const { analyse } = appWith([{ ...analysis, valid: false, category: 'other' }], embedder);
    const answer = await analyse();

    expect(answer.statusCode).toBe(200);
    expect(answer.json()).not.toHaveProperty('embedding');
    expect(embedder.calls).toHaveLength(0);
  });

  it('is any analysis while no embedding model is configured', async () => {
    const answer = await appWith([analysis]).analyse();
    expect(answer.statusCode).toBe(200);
    expect(answer.json()).not.toHaveProperty('embedding');
    expect(answer.json().meta.promptVersion).toBe('analyze-report.v3');
  });

  it('loses only the new fields when the vector holds something that is not a number', async () => {
    // An embedder that breaks its own promise: the route drops the extras, not the answer.
    const lying: Embedder = {
      model: 'vendor/embed-model',
      dimensions: 4,
      embed: async () => ({ model: 'vendor/embed-model', vector: [Number.NaN, 1, 2, 3] }),
    };
    const answer = await appWith([analysis], lying).analyse();
    expect(answer.statusCode).toBe(200);
    expect(answer.json()).not.toHaveProperty('embedding');
    expect(answer.json().category).toBe('road_damage');
  });
});
