import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { basename, dirname, join, relative } from 'node:path';
import { createInterface } from 'node:readline/promises';
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';
import { DailyBudget } from '../../src/adapters/daily-budget.js';
import { ModelEngine } from '../../src/adapters/model-engine.js';
import { OpenRouterProvider } from '../../src/adapters/openrouter-provider.js';
import type { PhotoLoader } from '../../src/adapters/photo-loader.js';
import { StubEngine } from '../../src/adapters/stub-engine.js';
import { parseEnv } from '../../src/config/env.js';
import { normalisePhoto } from '../../src/media/normalise-photo.js';
import { ANALYZE_REPORT_VERSION } from '../../src/prompts/analyze-report.v2.js';
import type { CivicEngine } from '../../src/ports/civic-engine.js';
import { NO_PHOTO, runClassification, scoreClassification } from './classification.js';
import { SPLITS, casesOf, loadDataset, type Split } from './dataset.js';
import { toMarkdown, type EvalResult, type Usage } from './report.js';

/**
 * RUNS AN EVALUATION SUITE
 *
 *   pnpm eval                              stub engine, tuning split, seed dataset
 *   pnpm eval --split test                 the held-out split: final numbers only
 *   pnpm eval --dataset eval/datasets/x.jsonl
 *
 * Writes a JSON result and a readable summary to eval/results/. A run against a
 * live model costs money, so it prints an estimate and waits for "yes" (or --yes).
 */

interface Target {
  name: string;
  model: string | null;
  promptVersion: string;
  /** Calls a paid model over the network. */
  live: boolean;
  engine: CivicEngine;
  estimateCostUsd(calls: number): number;
  usage(): Usage;
}

const TARGETS: Record<string, () => Target> = {
  stub: () => ({
    name: 'stub',
    model: null,
    promptVersion: 'none',
    live: false,
    engine: new StubEngine(),
    estimateCostUsd: () => 0,
    usage: () => ({ inputTokens: 0, outputTokens: 0, costUsd: 0 }),
  }),
  openrouter: () => {
    const env = parseEnv();
    const { OPENROUTER_API_KEY: apiKey, OPENROUTER_MODEL: model } = env;
    if (!apiKey || !model) fail('Set OPENROUTER_API_KEY and OPENROUTER_MODEL in ai/.env');
    const usage: Usage = { inputTokens: 0, outputTokens: 0, costUsd: 0 };
    const llm = new OpenRouterProvider({
      apiKey,
      model,
      reasoningEffort: env.OPENROUTER_REASONING_EFFORT,
      budget: new DailyBudget(env.AI_DAILY_BUDGET_USD),
      log: (call) => {
        usage.inputTokens += call.inputTokens;
        usage.outputTokens += call.outputTokens;
        usage.costUsd += call.costUsd ?? 0;
      },
    });
    return {
      name: [
        'openrouter',
        model.replace(/[^a-z0-9.]+/gi, '-'),
        ...(env.OPENROUTER_REASONING_EFFORT ? [`effort-${env.OPENROUTER_REASONING_EFFORT}`] : []),
      ].join('-'),
      model,
      promptVersion: ANALYZE_REPORT_VERSION,
      live: true,
      engine: new ModelEngine({
        llm,
        loadPhotos: evalPhotoLoader,
        deadlineMs: env.AI_REQUEST_DEADLINE_MS,
        fallback: new StubEngine(),
      }),
      // A report with photos cost about a tenth of a cent in the first live calls.
      estimateCostUsd: (calls) => calls * 0.004,
      usage: () => usage,
    };
  },
};

/** Reads a case's picture from eval/images. A text-only case has none. */
const evalPhotoLoader: PhotoLoader = async (paths) => {
  const pictures = paths.filter((path) => path !== NO_PHOTO);
  return Promise.all(
    pictures.map(
      async (path) =>
        (await normalisePhoto(await readFile(join(AI_ROOT, 'eval', 'images', path)))).jpeg,
    ),
  );
};

const AI_ROOT = join(dirname(fileURLToPath(import.meta.url)), '..', '..');

const { values } = parseArgs({
  options: {
    suite: { type: 'string', default: 'classification' },
    target: { type: 'string', default: 'stub' },
    split: { type: 'string', default: 'tune' },
    dataset: { type: 'string', default: join('eval', 'datasets', 'classification-seed.jsonl') },
    yes: { type: 'boolean', default: false },
  },
});

function fail(message: string): never {
  console.error(message);
  process.exit(1);
}

if (values.suite !== 'classification')
  fail(`Unknown suite "${values.suite}". Known: classification`);
const makeTarget = TARGETS[values.target];
if (!makeTarget)
  fail(`Unknown target "${values.target}". Known: ${Object.keys(TARGETS).join(', ')}`);
const split = values.split as Split | 'all';
if (split !== 'all' && !SPLITS.includes(split))
  fail(`Unknown split "${values.split}". Known: tune, test, all`);

const target = makeTarget();
const dataset = await loadDataset(join(AI_ROOT, values.dataset));
const cases = casesOf(dataset, split);
if (cases.length === 0) fail(`No cases in the ${split} split of ${values.dataset}`);

// e.g. classification-photos-v1: part of the result's file name, so two datasets never collide.
const datasetName = basename(values.dataset, '.jsonl');

const estimate = target.estimateCostUsd(cases.length);
console.log(`${cases.length} calls to ${target.name}; estimated cost $${estimate.toFixed(2)}`);
if (target.live && !values.yes) {
  const prompt = createInterface({ input: process.stdin, output: process.stdout });
  const answer = await prompt.question('This calls a paid model. Type "yes" to run: ');
  prompt.close();
  if (answer.trim().toLowerCase() !== 'yes') fail('Not run.');
}

const results = await runClassification(cases, target.engine);
const result: EvalResult = {
  suite: 'classification',
  date: new Date().toISOString().slice(0, 10),
  split,
  includesTestSplit: split !== 'tune',
  target: { name: target.name, model: target.model, promptVersion: target.promptVersion },
  dataset: { file: values.dataset, sha256: dataset.sha256 },
  scores: scoreClassification(results),
  usage: target.usage(),
  cases: results,
};

const base = join(
  AI_ROOT,
  'eval',
  'results',
  `${result.date}-${target.name}-${target.promptVersion}-${datasetName}-${split}`,
);
await mkdir(dirname(base), { recursive: true });
await writeFile(`${base}.json`, `${JSON.stringify(result, null, 2)}\n`);
await writeFile(`${base}.md`, toMarkdown(result));

const { scores } = result;
console.log(
  [
    `category macro-F1 ${scores.category.macroF1.toFixed(3)}`,
    `accuracy ${(scores.category.accuracy * 100).toFixed(1)}%`,
    `real issues kept ${scores.validity.keptAsValid}/${scores.validity.realIssues}`,
    `errors ${scores.errors}`,
    `outside contract ${scores.schemaFailures}`,
  ].join(' | '),
);
console.log(`written: ${relative(AI_ROOT, base)}.json and .md`);
