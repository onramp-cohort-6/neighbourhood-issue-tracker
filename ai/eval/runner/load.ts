import { mkdir, writeFile } from 'node:fs/promises';
import { createServer } from 'node:http';
import type { AddressInfo } from 'node:net';
import { availableParallelism, totalmem } from 'node:os';
import { dirname, join, relative } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';
import { AI_ENDPOINTS } from '@nit/shared';
import sharp from 'sharp';
import { ConcurrencyLimit } from '../../src/adapters/concurrency-limit.js';
import { ModelEngine } from '../../src/adapters/model-engine.js';
import { httpPhotoLoader } from '../../src/adapters/photo-loader.js';
import { buildApp } from '../../src/app.js';
import { parseEnv } from '../../src/config/env.js';
import { normalisePhoto } from '../../src/media/normalise-photo.js';
import {
  ProviderError,
  type LlmProvider,
  type StructuredAnswer,
  type StructuredRequest,
} from '../../src/ports/llm-provider.js';
import type { Analysis } from '../../src/prompts/analyze-report.v3.js';
import { contractRoutes } from '../../src/routes/contract-routes.js';
import { percentile } from './metrics.js';

/**
 * LOAD CHECK: many reports at the same moment
 *
 *   pnpm load                        20 reports at once, the default limit
 *   pnpm load --reports 40 --at-once 4
 *   pnpm load --no-photo-reuse       as if PHOTO_REUSE_SECONDS were 0, to compare
 *
 * Costs nothing and leaves this machine for nothing. The model is simulated: it answers
 * after the times measured on the photo set (P50 3.1 s, P95 4.6 s), and like the real
 * adapter it gives up at the request's deadline. Everything else is real: the HTTP app,
 * the checks, and the download and resizing of a 6-megapixel photo for every report,
 * each its own, from a server inside this check. It shows how long the last report of a
 * burst waits, and how many are refused or time out.
 *
 * After the burst it asks for five photos twice, alone: what a second question about a
 * report (the comparison with nearby issues, a report sent again) spends on its photos.
 *
 * The result depends on the machine: resizing photos is processor work, so the
 * processor count and the time to resize one photo alone are recorded with it.
 */

const AI_ROOT = join(dirname(fileURLToPath(import.meta.url)), '..', '..');
const TOKEN = 'load-check-token-0123456789';
/** Seconds a model call takes, cycled: the spread measured on 2026-12-18. */
const MODEL_SECONDS = [2.6, 2.9, 3.1, 3.1, 3.3, 3.6, 4.6];

const { values } = parseArgs({
  options: {
    reports: { type: 'string', default: '20' },
    'at-once': { type: 'string' },
    'no-photo-reuse': { type: 'boolean', default: false },
  },
});
const env = parseEnv({ CIVIC_AI_TOKEN: TOKEN, LOG_LEVEL: 'silent' });
const reports = Number(values.reports);
const atOnce = Number(values['at-once'] ?? env.AI_MAX_CONCURRENT_REQUESTS);
if (!Number.isInteger(reports) || reports < 1 || !Number.isInteger(atOnce) || atOnce < 1) {
  console.error('--reports and --at-once must be whole numbers above zero');
  process.exit(1);
}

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

let calls = 0;
let open = 0;
let mostOpenAtOnce = 0;
const simulatedModel: LlmProvider = {
  async generate<T>(request: StructuredRequest<T>): Promise<StructuredAnswer<T>> {
    const seconds = MODEL_SECONDS[calls % MODEL_SECONDS.length] as number;
    calls += 1;
    open += 1;
    mostOpenAtOnce = Math.max(mostOpenAtOnce, open);
    // Like the real adapter: no answer by the deadline is a timeout, not a late answer.
    const timeLeft = request.deadline - Date.now();
    await new Promise((resolve) => setTimeout(resolve, Math.min(seconds * 1000, timeLeft)));
    open -= 1;
    if (seconds * 1000 > timeLeft) throw new ProviderError('timeout', 'simulated');
    return {
      value: request.schema.parse(analysis),
      model: 'simulated',
      provider: null,
      usage: { inputTokens: 0, outputTokens: 0, costUsd: 0 },
      attempts: 1,
    };
  },
};

// A phone-sized photo with noise in it, so encoding it is as much work as a real one.
const upload = await sharp({
  create: {
    width: 3000,
    height: 2000,
    channels: 3,
    background: '#777',
    noise: { type: 'gaussian', mean: 128, sigma: 40 },
  },
})
  .jpeg({ quality: 90 })
  .toBuffer();

// The API's part: any path under /v1/media is the photo.
const media = createServer((_req, res) => res.end(upload));
await new Promise<void>((resolve) => media.listen(0, '127.0.0.1', resolve));
const mediaOrigin = `http://127.0.0.1:${(media.address() as AddressInfo).port}`;
const photoLink = (name: string, signature: string) =>
  `${mediaOrigin}/v1/media/${name}.jpg?sig=${signature}`;

const reuseSeconds = values['no-photo-reuse'] ? 0 : env.PHOTO_REUSE_SECONDS;
const loadPhotos = httpPhotoLoader({
  allowedOrigins: [mediaOrigin],
  maxBytes: env.PHOTO_MAX_BYTES,
  timeoutMs: env.PHOTO_FETCH_TIMEOUT_MS,
  ...(reuseSeconds > 0 && {
    reuse: { ttlMs: reuseSeconds * 1000, maxBytes: env.PHOTO_REUSE_MAX_BYTES },
  }),
});

const app = buildApp(env, {
  contractRoutes: contractRoutes(
    new ModelEngine({
      llm: simulatedModel,
      loadPhotos,
      deadlineMs: env.AI_REQUEST_DEADLINE_MS,
      maxOutputTokens: env.AI_MAX_OUTPUT_TOKENS,
      limit: new ConcurrencyLimit(atOnce),
    }),
  ),
});

const aloneStarted = performance.now();
await normalisePhoto(upload);
const photoAloneMs = Math.round(performance.now() - aloneStarted);

let peakMemoryMb = 0;
const sampler = setInterval(() => {
  peakMemoryMb = Math.max(peakMemoryMb, process.memoryUsage().rss / 1024 / 1024);
}, 100);

console.log(`${reports} reports at the same moment, ${atOnce} at once ...`);
const started = performance.now();
const outcomes = await Promise.all(
  Array.from({ length: reports }, async (_, index) => {
    const sent = performance.now();
    const response = await app.inject({
      method: 'POST',
      url: AI_ENDPOINTS.analyzeReport,
      headers: { authorization: `Bearer ${TOKEN}`, 'x-contract-version': '1' },
      payload: {
        reportId: `rep_${index}`,
        municipalityId: 'mun_load',
        description: `report ${index}`,
        locale: 'en',
        photoUrls: [photoLink(`report-${index}`, 'first')],
        location: { lat: 33.98, lng: 35.63 },
      },
    });
    return { status: response.statusCode, ms: Math.round(performance.now() - sent) };
  }),
);
const totalMs = Math.round(performance.now() - started);

// Five photos, each asked for twice with a new signature, with nothing else running.
const askedTwice = { firstMs: 0, againMs: 0 };
const PHOTOS_ASKED_TWICE = 5;
for (let index = 0; index < PHOTOS_ASKED_TWICE; index += 1) {
  for (const [signature, sum] of [
    ['first', 'firstMs'],
    ['second', 'againMs'],
  ] as const) {
    const asked = performance.now();
    await loadPhotos([photoLink(`again-${index}`, signature)]);
    askedTwice[sum] += (performance.now() - asked) / PHOTOS_ASKED_TWICE;
  }
}
clearInterval(sampler);
await app.close();
media.closeAllConnections();
await new Promise((resolve) => media.close(resolve));

const statuses: Record<string, number> = {};
for (const { status } of outcomes) statuses[status] = (statuses[status] ?? 0) + 1;
const latencies = outcomes.map((outcome) => outcome.ms);
const result = {
  suite: 'load',
  date: new Date().toISOString().slice(0, 10),
  reports,
  atOnce,
  deadlineMs: env.AI_REQUEST_DEADLINE_MS,
  simulatedModelSeconds: MODEL_SECONDS,
  statuses,
  answered: statuses['200'] ?? 0,
  mostOpenAtOnce,
  latencyMs: {
    p50: percentile(latencies, 50),
    p95: percentile(latencies, 95),
    max: Math.max(...latencies),
  },
  totalMs,
  peakMemoryMb: Math.round(peakMemoryMb),
  photoReuseSeconds: reuseSeconds,
  /** Downloading and resizing one photo alone: the first time, and when asked again. */
  photoMs: { first: Math.round(askedTwice.firstMs), again: Math.round(askedTwice.againMs) },
  machine: {
    processors: availableParallelism(),
    memoryMb: Math.round(totalmem() / 1024 / 1024),
    /** Resizing the test photo once, with nothing else running in the process. */
    photoAloneMs,
  },
};

const base = join(
  AI_ROOT,
  'eval',
  'results',
  `${result.date}-load-simulated-${reports}-reports-${atOnce}-at-once${reuseSeconds > 0 ? '' : '-no-photo-reuse'}`,
);
const markdown = [
  `# Load check: ${reports} reports at the same moment, ${atOnce} at once, ${result.date}`,
  '',
  'The model is simulated: it answers after the times measured on the photo set and gives up',
  'at the deadline, as the real adapter does. The HTTP app, the checks and the download and',
  'resizing of a 6-megapixel photo per report, each its own, are real. Nothing leaves this machine.',
  reuseSeconds > 0
    ? `A resized photo is kept for ${reuseSeconds} s (PHOTO_REUSE_SECONDS).`
    : 'Resized photos are not kept (--no-photo-reuse).',
  '',
  `Machine: ${result.machine.processors} processor(s), ${result.machine.memoryMb} MB of memory. Resizing one photo`,
  `alone took ${photoAloneMs} ms here. Photo work is processor work, so these times depend on the machine.`,
  '',
  '| Measure | Result |',
  '| ------- | ------ |',
  `| Answered with 200 | ${result.answered} of ${reports} |`,
  `| Other statuses | ${
    Object.entries(statuses)
      .filter(([status]) => status !== '200')
      .map(([status, count]) => `${count} x ${status}`)
      .join(', ') || 'none'
  } |`,
  `| Most model calls open at once | ${mostOpenAtOnce} (limit ${atOnce}) |`,
  `| Time to answer, P50 | ${result.latencyMs.p50} ms |`,
  `| Time to answer, P95 | ${result.latencyMs.p95} ms |`,
  `| Time to answer, slowest | ${result.latencyMs.max} ms (deadline ${result.deadlineMs} ms) |`,
  `| Peak memory of the process | ${result.peakMemoryMb} MB |`,
  `| One photo alone, first time | ${result.photoMs.first} ms |`,
  `| The same photo asked for again | ${result.photoMs.again} ms |`,
  '',
].join('\n');

await mkdir(dirname(base), { recursive: true });
await writeFile(`${base}.json`, `${JSON.stringify(result, null, 2)}\n`);
await writeFile(`${base}.md`, markdown);
console.log(
  [
    `answered ${result.answered}/${reports} (${JSON.stringify(statuses)})`,
    `most at once ${mostOpenAtOnce}`,
    `P50 ${result.latencyMs.p50} ms`,
    `P95 ${result.latencyMs.p95} ms`,
    `slowest ${result.latencyMs.max} ms`,
    `peak memory ${result.peakMemoryMb} MB`,
    `one photo alone ${photoAloneMs} ms`,
    `a photo first ${result.photoMs.first} ms, again ${result.photoMs.again} ms`,
  ].join(' | '),
);
console.log(`written: ${relative(AI_ROOT, base)}.json and .md`);
