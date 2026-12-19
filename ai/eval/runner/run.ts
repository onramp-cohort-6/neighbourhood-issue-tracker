import { mkdir, writeFile } from 'node:fs/promises';
import { dirname, join, relative } from 'node:path';
import { createInterface } from 'node:readline/promises';
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';
import { StubEngine } from '../../src/adapters/stub-engine.js';
import type { CivicEngine } from '../../src/ports/civic-engine.js';
import { runClassification, scoreClassification } from './classification.js';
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
  `${result.date}-${target.name}-${target.promptVersion}-${result.suite}-${split}`,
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
