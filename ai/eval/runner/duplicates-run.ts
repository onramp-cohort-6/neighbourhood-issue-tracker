import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { basename, dirname, join, relative } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';
import { DailyBudget } from '../../src/adapters/daily-budget.js';
import { OpenRouterEmbedder } from '../../src/adapters/openrouter-embedder.js';
import { parseEnv } from '../../src/config/env.js';
import type { Embedder } from '../../src/ports/embedder.js';
import { SPLITS, type Split } from './dataset.js';
import { pairsMarkdown, parsePairs, runPairs, scorePairs, type PairsResult } from './duplicates.js';
import { HashingEmbedder } from './hashing-embedder.js';
import { percentile } from './metrics.js';

/**
 * RUNS THE DUPLICATES SUITE
 *
 *   pnpm eval:duplicates                              the baseline without a model: free
 *   pnpm eval:duplicates --model baai/bge-m3 --yes    an embedding model through OpenRouter
 *   pnpm eval:duplicates --split test                 the held-out split: final numbers only
 *
 * Without --model it uses OPENROUTER_EMBEDDING_MODEL when that is set, and the
 * baseline otherwise. A run against a model costs money, though very little (two
 * short texts per pair), so it still waits for --yes.
 */
const AI_ROOT = join(dirname(fileURLToPath(import.meta.url)), '..', '..');
const BASELINE = 'baseline';
/** Above what any listed model charged for two short texts on 2026-12-21. */
const COST_PER_PAIR_USD = 0.00002;

function fail(message: string): never {
  console.error(message);
  process.exit(1);
}

const { values } = parseArgs({
  options: {
    model: { type: 'string' },
    split: { type: 'string', default: 'tune' },
    dataset: { type: 'string', default: join('eval', 'datasets', 'duplicate-pairs-v1.jsonl') },
    yes: { type: 'boolean', default: false },
  },
});

const split = values.split as Split | 'all';
if (split !== 'all' && !SPLITS.includes(split))
  fail(`Unknown split "${values.split}". Known: tune, test, all`);

const env = parseEnv();
const modelId = values.model ?? env.OPENROUTER_EMBEDDING_MODEL ?? BASELINE;
let costUsd = 0;
const latencies: number[] = [];
let embedder: Embedder;
if (modelId === BASELINE) {
  embedder = new HashingEmbedder(env.EMBEDDING_DIMENSIONS);
} else {
  const apiKey = env.OPENROUTER_API_KEY;
  if (!apiKey) fail('Set OPENROUTER_API_KEY in ai/.env');
  embedder = new OpenRouterEmbedder({
    apiKey,
    model: modelId,
    dimensions: env.EMBEDDING_DIMENSIONS,
    budget: new DailyBudget(env.AI_DAILY_BUDGET_USD),
    log: (call) => {
      costUsd += call.costUsd ?? 0;
      latencies.push(call.latencyMs);
    },
  });
}
const live = modelId !== BASELINE;

const dataset = parsePairs(await readFile(join(AI_ROOT, values.dataset), 'utf8'), values.dataset);
const cases = dataset.cases.filter((item) => split === 'all' || item.split === split);
if (cases.length === 0) fail(`No pairs in the ${split} split of ${values.dataset}`);

console.log(
  `${cases.length} pairs, ${cases.length * 2} texts to ${embedder.model}; estimated cost $${(live ? cases.length * COST_PER_PAIR_USD : 0).toFixed(4)} at most`,
);
if (live && !values.yes) fail('This calls a paid model. Run again with --yes.');

const results = await runPairs(cases, embedder);
const date = new Date().toISOString().slice(0, 10);
const name = live
  ? `openrouter-${modelId.replace(/[^a-z0-9.]+/gi, '-')}`
  : 'baseline-hashed-trigrams';
const result: PairsResult = {
  suite: 'duplicates',
  date,
  split,
  includesTestSplit: split !== 'tune',
  embedder: { name, model: embedder.model, dimensions: embedder.dimensions },
  dataset: { file: values.dataset, sha256: dataset.sha256 },
  scores: scorePairs(results),
  costUsd,
  latencyMs: live ? { p50: percentile(latencies, 50), p95: percentile(latencies, 95) } : null,
  cases: results,
};

const { scores } = result;
console.log(
  [
    `area under the curve ${scores.areaUnderCurve?.toFixed(3) ?? 'n/a'}`,
    `same: lowest ${scores.same.similarity?.lowest.toFixed(3) ?? 'n/a'}`,
    `different: highest ${scores.different.similarity?.highest.toFixed(3) ?? 'n/a'}`,
    `cleanly separated ${scores.cleanlySeparated ? 'yes' : 'no'}`,
    `not embedded ${scores.failed}`,
  ].join(' | '),
);

const base = join(
  AI_ROOT,
  'eval',
  'results',
  `${date}-${name}-${basename(values.dataset, '.jsonl')}-${split}`,
);
await mkdir(dirname(base), { recursive: true });
await writeFile(`${base}.json`, `${JSON.stringify(result, null, 2)}\n`);
await writeFile(`${base}.md`, pairsMarkdown(result, cases));
console.log(`written: ${relative(AI_ROOT, base)}.json and .md`);
