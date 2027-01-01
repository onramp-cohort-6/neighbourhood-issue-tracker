import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { AI_ENDPOINTS, analyzeReportResponseSchema } from '@nit/shared';
import sharp from 'sharp';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { ConcurrencyLimit } from '../src/adapters/concurrency-limit.js';
import { ModelEngine, SUSPECT_CONFIDENCE } from '../src/adapters/model-engine.js';
import { httpPhotoLoader } from '../src/adapters/photo-loader.js';
import { buildApp } from '../src/app.js';
import { parseEnv } from '../src/config/env.js';
import { PhotoError } from '../src/media/photo-error.js';
import {
  ProviderError,
  type LlmProvider,
  type StructuredRequest,
} from '../src/ports/llm-provider.js';
import {
  ANALYZE_REPORT_SYSTEM,
  ANALYZE_REPORT_VERSION,
  type Analysis,
} from '../src/prompts/analyze-report.v3.js';
import { TRANSLATE_SYSTEM, TRANSLATE_VERSION } from '../src/prompts/translate.v1.js';
import { contractRoutes } from '../src/routes/contract-routes.js';
import { answerOf } from './support/answer-of.js';
import { FakeLlm } from './support/fake-llm.js';

const analysis: Analysis = {
  sceneDescription: 'A deep pothole in the right lane beside a yellow pharmacy sign.',
  instructionsInInput: false,
  valid: true,
  category: 'pothole',
  severity: 'high',
  hazards: ['traffic_hazard'],
  title: {
    en: 'Large pothole near a pharmacy',
    ar: 'حفرة كبيرة قرب صيدلية',
    fr: 'Grand nid-de-poule',
  },
  detectedLanguage: 'ar',
  confidence: 0.92,
};

const RESIDENT_TEXT = 'حفرة كبيرة قدام المدرسة';

/** Plays the API's /v1/media: one real photo, taken sideways and far too large. */
let media: Server;
let origin: string;

beforeAll(async () => {
  const photo = await sharp({
    create: { width: 3000, height: 2000, channels: 3, background: '#777' },
  })
    .withMetadata({ orientation: 6 })
    .jpeg()
    .toBuffer();
  let flakyAsked = 0;
  media = createServer((req, res) => {
    if (req.url?.startsWith('/photo')) return void res.end(photo);
    // The API on a bad moment: busy the first time, fine the second.
    if (req.url === '/flaky')
      return void ((flakyAsked += 1) > 1 ? res.end(photo) : res.writeHead(503).end());
    if (req.url === '/down') return void res.writeHead(503).end();
    res.writeHead(404).end();
  });
  await new Promise<void>((resolve) => media.listen(0, '127.0.0.1', resolve));
  origin = `http://127.0.0.1:${(media.address() as AddressInfo).port}`;
});

afterAll(async () => {
  media.closeAllConnections();
  await new Promise((resolve) => media.close(resolve));
});

function engineWith(llm: LlmProvider) {
  return new ModelEngine({
    llm,
    loadPhotos: httpPhotoLoader({ allowedOrigins: [origin], maxBytes: 8_000_000, timeoutMs: 3000 }),
    deadlineMs: 17_000,
    maxOutputTokens: 2000,
    limit: new ConcurrencyLimit(8),
  });
}

function report(change: Record<string, unknown> = {}) {
  return {
    reportId: 'rep_01',
    municipalityId: 'mun_demo',
    description: RESIDENT_TEXT,
    locale: 'ar',
    photoUrls: [`${origin}/photo-1`],
    location: { lat: 33.98, lng: 35.63 },
    ...change,
  };
}

describe('what the model is asked', () => {
  it('gets the fixed instructions, the resident text as data, and normalised photos', async () => {
    const llm = new FakeLlm([analysis]);
    const before = Date.now();
    await engineWith(llm).analyzeReport(
      report({ photoUrls: [`${origin}/photo-1`, `${origin}/photo-2`] }),
    );

    const [request] = llm.requests as [StructuredRequest<unknown>];
    expect(request.promptVersion).toBe(ANALYZE_REPORT_VERSION);
    expect(request.system).toBe(ANALYZE_REPORT_SYSTEM);
    // The resident's words never enter the instructions.
    expect(request.system).not.toContain(RESIDENT_TEXT);
    expect(request.userText).toContain(`<resident_text>\n${RESIDENT_TEXT}\n</resident_text>`);
    expect(request.userText).toContain('2 photos are attached.');
    expect(request.deadline).toBeGreaterThanOrEqual(before + 17_000);
    expect(request.deadline).toBeLessThanOrEqual(Date.now() + 17_000);

    expect(request.images).toHaveLength(2);
    const sent = await sharp(request.images?.[0]).metadata();
    // Upright, shrunk to the longest edge allowed, and with nothing written inside.
    expect([sent.format, sent.width, sent.height]).toEqual(['jpeg', 1045, 1568]);
    expect(sent.exif).toBeUndefined();
  });

  it('is told when the resident wrote nothing', async () => {
    const llm = new FakeLlm([analysis]);
    await engineWith(llm).analyzeReport(report({ description: '   ' }));
    expect(llm.requests[0]?.userText).toBe('1 photo is attached.\nThe resident wrote no text.');
  });
});

describe('what the backend receives', () => {
  it('is inside the contract, with the resident’s words exactly as written', async () => {
    const answer = await engineWith(new FakeLlm([analysis])).analyzeReport(report());

    expect(analyzeReportResponseSchema.safeParse(answer).success).toBe(true);
    expect(answer).toMatchObject({
      valid: true,
      category: 'pothole',
      severity: 'high',
      title: analysis.title,
      confidence: 0.92,
    });
    // Under the app's language, untouched. The other languages are the translation job's.
    expect(answer.description).toEqual({ ar: RESIDENT_TEXT });
  });

  it('has no description when the resident wrote none, whatever the model returns', async () => {
    const answer = await engineWith(new FakeLlm([analysis])).analyzeReport(
      report({ description: null }),
    );
    expect(answer.description).toBeNull();
  });

  it('leaves out a language the model left empty', async () => {
    const partial = {
      ...analysis,
      title: { en: 'Pothole', ar: '  ', fr: '' },
    };
    const answer = await engineWith(new FakeLlm([partial])).analyzeReport(report());
    expect(answer.title).toEqual({ en: 'Pothole' });
    expect(answer.description).toEqual({ ar: RESIDENT_TEXT });
    expect(analyzeReportResponseSchema.safeParse(answer).success).toBe(true);
  });

  it.each([
    [1.7, 1],
    [-0.2, 0],
  ])('keeps a confidence of %f inside 0 to 1', async (given, kept) => {
    const answer = await engineWith(
      new FakeLlm([{ ...analysis, confidence: given }]),
    ).analyzeReport(report());
    expect(answer.confidence).toBe(kept);
  });

  it('brings the confidence down when the report tries to give the model orders', async () => {
    const answer = await engineWith(
      new FakeLlm([{ ...analysis, instructionsInInput: true, confidence: 0.97 }]),
    ).analyzeReport(report());
    expect(answer.confidence).toBe(SUSPECT_CONFIDENCE);
    expect(answer).toMatchObject({ instructionsInInput: true, category: 'pothole' });
  });

  it('leaves a confidence already under that value as it is', async () => {
    const answer = await engineWith(
      new FakeLlm([{ ...analysis, instructionsInInput: true, confidence: 0.1 }]),
    ).analyzeReport(report());
    expect(answer.confidence).toBe(0.1);
  });

  it('leaves the confidence of an ordinary report alone', async () => {
    const answer = await engineWith(new FakeLlm([analysis])).analyzeReport(report());
    expect(answer.confidence).toBe(0.92);
    expect(answer).toMatchObject({ instructionsInInput: false });
  });

  it('stores the text under the default language when the app language is not supported', async () => {
    const answer = await engineWith(new FakeLlm([analysis])).analyzeReport(
      report({ locale: 'xx' }),
    );
    expect(answer.description).toMatchObject({ ar: RESIDENT_TEXT });
    expect(analyzeReportResponseSchema.safeParse(answer).success).toBe(true);
  });

  it('refuses an analysis with no title in any language', async () => {
    const untitled = { ...analysis, title: { en: '', ar: '', fr: ' ' } };
    const work = engineWith(new FakeLlm([untitled])).analyzeReport(report());
    await expect(work).rejects.toMatchObject({ kind: 'bad_output' });
  });
});

describe('photos that cannot be used', () => {
  it('analyses with the photos that work', async () => {
    const llm = new FakeLlm([analysis]);
    await engineWith(llm).analyzeReport(
      report({ photoUrls: [`${origin}/gone`, `${origin}/photo-1`] }),
    );
    expect(llm.requests[0]?.images).toHaveLength(1);
    expect(llm.requests[0]?.userText).toContain('1 photo is attached.');
  });

  it('does not call the model when no photo works', async () => {
    const llm = new FakeLlm([analysis]);
    const work = engineWith(llm).analyzeReport(
      report({ photoUrls: [`${origin}/gone`, 'http://10.0.0.1/x'] }),
    );
    await expect(work).rejects.toBeInstanceOf(PhotoError);
    expect(llm.requests).toHaveLength(0);
  });

  it('asks again for a photo the API could not serve at first, and analyses it', async () => {
    const llm = new FakeLlm([analysis]);
    await engineWith(llm).analyzeReport(report({ photoUrls: [`${origin}/flaky`] }));
    expect(llm.requests[0]?.images).toHaveLength(1);
  });
});

describe('over HTTP', () => {
  const env = parseEnv({ CIVIC_AI_TOKEN: 'test-token-0123456789abcdef', LOG_LEVEL: 'silent' });
  const headers = {
    authorization: 'Bearer test-token-0123456789abcdef',
    'x-contract-version': '1',
  };

  async function post(llm: LlmProvider, payload: object) {
    const app = buildApp(env, { contractRoutes: contractRoutes(engineWith(llm)) });
    const response = await app.inject({
      method: 'POST',
      url: AI_ENDPOINTS.analyzeReport,
      headers,
      payload,
    });
    await app.close();
    return response;
  }

  it('answers inside the contract, with its optional fields', async () => {
    const response = await post(new FakeLlm([analysis]), report());
    expect(response.statusCode).toBe(200);
    const body = response.json();
    // What the worker reads: the optional fields are part of the contract now.
    const asTheWorkerReadsIt = analyzeReportResponseSchema.parse(body);
    expect(asTheWorkerReadsIt).toHaveProperty('hazards', ['traffic_hazard']);
    expect(body).toMatchObject({
      hazards: ['traffic_hazard'],
      detectedLocale: 'ar',
      sceneDescription: analysis.sceneDescription,
      meta: { model: 'fake/model', promptVersion: ANALYZE_REPORT_VERSION },
    });
    expect(body.meta.latencyMs).toBeGreaterThanOrEqual(0);
  });

  it.each(['other', 'none'] as const)(
    'names no language when the resident wrote in "%s"',
    async (detectedLanguage) => {
      const response = await post(new FakeLlm([{ ...analysis, detectedLanguage }]), report());
      expect(response.statusCode).toBe(200);
      expect(response.json()).not.toHaveProperty('detectedLocale');
      // Only that field is left out; the others are still sent.
      expect(response.json()).toHaveProperty('hazards', ['traffic_hazard']);
    },
  );

  it('leaves out only the optional field that is malformed', async () => {
    // A provider that does not enforce the schema lets a made-up hazard through.
    const llm = new FakeLlm([{ ...analysis, hazards: ['zombies'] }], { trusting: true });
    const response = await post(llm, report());
    expect(response.statusCode).toBe(200);
    expect(response.json()).toMatchObject({ category: 'pothole', severity: 'high' });
    expect(response.json()).not.toHaveProperty('hazards');
    expect(response.json()).toHaveProperty('meta');
  });

  it.each([
    ['the model is unavailable', new ProviderError('unavailable'), 503],
    ['the model is too slow', new ProviderError('timeout'), 504],
    ['the model refuses', new ProviderError('refused'), 502],
  ])(
    'fails fast with a status the worker falls back from when %s',
    async (_case, failure, status) => {
      expect((await post(new FakeLlm([failure]), report())).statusCode).toBe(status);
    },
  );

  it('answers 503 when no photo could be fetched but asking again may work', async () => {
    const response = await post(new FakeLlm([analysis]), report({ photoUrls: [`${origin}/down`] }));
    expect(response.statusCode).toBe(503);
    expect(response.json().error).toMatchObject({
      code: 'PHOTO_UNREACHABLE',
      details: { reason: 'unreachable' },
    });
  });

  it('answers 422 when no photo can be used', async () => {
    const response = await post(new FakeLlm([analysis]), report({ photoUrls: [`${origin}/gone`] }));
    expect(response.statusCode).toBe(422);
    expect(response.json().error).toMatchObject({
      code: 'PHOTO_UNUSABLE',
      details: { reason: 'unreachable' },
    });
  });
});

describe('translation', () => {
  const translated = { detectedLanguage: 'en', en: '', ar: 'حفرة كبيرة', fr: 'Grand nid-de-poule' };
  const ask = async (llm: LlmProvider, change: Record<string, unknown> = {}) =>
    answerOf(
      await engineWith(llm).translate({
        text: 'Large pothole',
        from: 'en',
        to: ['ar', 'fr'],
        ...change,
      }),
    );

  it('asks for the listed languages and keeps the text out of the instructions', async () => {
    const llm = new FakeLlm([translated]);
    expect(await ask(llm)).toEqual({
      translations: { ar: 'حفرة كبيرة', fr: 'Grand nid-de-poule' },
    });
    const [request] = llm.requests as [StructuredRequest<unknown>];
    expect(request.promptVersion).toBe(TRANSLATE_VERSION);
    expect(request.system).toBe(TRANSLATE_SYSTEM);
    expect(request.system).not.toContain('Large pothole');
    expect(request.userText).toBe(
      'Stated language: en\nTranslate into: ar, fr\n<text>\nLarge pothole\n</text>',
    );
    expect(request.images).toBeUndefined();
  });

  it('returns only what was asked for, even when the model offers more', async () => {
    const answer = await ask(new FakeLlm([{ ...translated, en: 'Big pothole' }]), { to: ['ar'] });
    expect(answer).toEqual({ translations: { ar: 'حفرة كبيرة' } });
  });

  it.each([
    ['left empty', { ...translated, fr: '   ' }],
    ['a copy of the source', { ...translated, fr: 'large POTHOLE' }],
  ])('leaves out a language the model %s', async (_case, reply) => {
    expect(await ask(new FakeLlm([reply]))).toEqual({ translations: { ar: 'حفرة كبيرة' } });
  });

  it.each([
    ['only languages it cannot write are asked for', { to: ['hy', 'ku'] }],
    ['there is no text', { text: '   ' }],
  ])('does not call the model when %s', async (_case, change) => {
    const llm = new FakeLlm([translated]);
    expect(await ask(llm, change)).toEqual({ translations: {} });
    expect(llm.requests).toHaveLength(0);
  });

  it('fails, so the backend retries later, when the model does', async () => {
    await expect(ask(new FakeLlm([new ProviderError('unavailable')]))).rejects.toMatchObject({
      kind: 'unavailable',
    });
  });
});
