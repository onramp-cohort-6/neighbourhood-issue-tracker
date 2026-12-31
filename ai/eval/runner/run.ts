import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { basename, dirname, join, relative } from 'node:path';
import { createInterface } from 'node:readline/promises';
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';
import { ConcurrencyLimit } from '../../src/adapters/concurrency-limit.js';
import { DailyBudget } from '../../src/adapters/daily-budget.js';
import { ModelDigestWriter } from '../../src/adapters/model-digest-writer.js';
import { ModelEngine } from '../../src/adapters/model-engine.js';
import { OpenRouterProvider } from '../../src/adapters/openrouter-provider.js';
import type { PhotoLoader } from '../../src/adapters/photo-loader.js';
import { StubEngine } from '../../src/adapters/stub-engine.js';
import { TemplateDigestWriter } from '../../src/adapters/template-digest-writer.js';
import { parseEnv } from '../../src/config/env.js';
import { normalisePhoto } from '../../src/media/normalise-photo.js';
import { ANALYZE_REPORT_VERSION } from '../../src/prompts/analyze-report.v3.js';
import { MATCH_FIELD_ROLE_VERSION } from '../../src/prompts/match-field-role.v1.js';
import { SUMMARIZE_DIGEST_VERSION } from '../../src/prompts/summarize-digest.v1.js';
import type { CivicEngine } from '../../src/ports/civic-engine.js';
import type { DigestWriter } from '../../src/ports/digest-writer.js';
import { NO_PHOTO, runClassification, scoreClassification } from './classification.js';
import { SPLITS, casesOf, loadDataset, type Split } from './dataset.js';
import {
  digestMarkdown,
  parseDigestDataset,
  runDigest,
  scoreDigest,
  type DigestResult,
} from './digest.js';
import { toMarkdown, type EvalResult, type Usage } from './report.js';
import {
  parseRoutingDataset,
  routingMarkdown,
  runRouting,
  scoreRouting,
  type RoutingResult,
} from './routing.js';

/**
 * RUNS AN EVALUATION SUITE
 *
 *   pnpm eval                              classification, stub engine, tuning split
 *   pnpm eval --suite routing              which team gets an issue
 *   pnpm eval --suite digest               the weekly digest of a municipality
 *   pnpm eval --target openrouter          a live model (asks before spending)
 *   pnpm eval --split test                 the held-out split: final numbers only
 *   pnpm eval --dataset eval/datasets/x.jsonl
 *
 * Writes a JSON result and a readable summary to eval/results/. A run against a
 * live model costs money, so it prints an estimate and waits for "yes" (or --yes).
 */

/** What differs between suites: the prompt being measured, the data, the cost of a call. */
const SUITES = {
  classification: {
    promptVersion: ANALYZE_REPORT_VERSION,
    dataset: join('eval', 'datasets', 'classification-seed.jsonl'),
    // A report with photos cost about a third of a cent in the first live calls.
    costPerCallUsd: 0.004,
  },
  routing: {
    promptVersion: MATCH_FIELD_ROLE_VERSION,
    dataset: join('eval', 'datasets', 'routing-v1.jsonl'),
    // Text only, and a one-word answer.
    costPerCallUsd: 0.001,
  },
  digest: {
    promptVersion: SUMMARIZE_DIGEST_VERSION,
    dataset: join('eval', 'datasets', 'digest-weeks-v1.jsonl'),
    // Text only, but the answer is three languages long.
    costPerCallUsd: 0.005,
  },
} as const;
type Suite = keyof typeof SUITES;

interface Target {
  name: string;
  model: string | null;
  promptVersion: string;
  /** Calls a paid model over the network. */
  live: boolean;
  engine: CivicEngine;
  digest: DigestWriter;
  /** How many numbers the digest writer has refused so far. */
  refusedNumbers(): number;
  usage(): Usage;
  /** How many times a model was asked so far. */
  modelCalls(): number;
}

const TARGETS: Record<string, (suite: Suite) => Target> = {
  stub: () => ({
    name: 'stub',
    model: null,
    promptVersion: 'none',
    live: false,
    engine: new StubEngine(),
    digest: new TemplateDigestWriter(),
    refusedNumbers: () => 0,
    usage: () => ({ inputTokens: 0, outputTokens: 0, costUsd: 0 }),
    modelCalls: () => 0,
  }),
  openrouter: (suite) => {
    const env = parseEnv();
    const { OPENROUTER_API_KEY: apiKey, OPENROUTER_MODEL: model } = env;
    if (!apiKey || !model) fail('Set OPENROUTER_API_KEY and OPENROUTER_MODEL in ai/.env');
    const usage: Usage = { inputTokens: 0, outputTokens: 0, costUsd: 0 };
    let calls = 0;
    let refused = 0;
    const work = {
      deadlineMs: env.AI_REQUEST_DEADLINE_MS,
      maxOutputTokens: env.AI_MAX_OUTPUT_TOKENS,
      // Cases are sent one at a time, so nothing ever waits.
      limit: new ConcurrencyLimit(1),
    };
    const llm = new OpenRouterProvider({
      apiKey,
      model,
      reasoningEffort: env.OPENROUTER_REASONING_EFFORT,
      budget: new DailyBudget(env.AI_DAILY_BUDGET_USD),
      log: (call) => {
        calls += 1;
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
      promptVersion: SUITES[suite].promptVersion,
      live: true,
      engine: new ModelEngine({ ...work, llm, loadPhotos: evalPhotoLoader }),
      digest: new ModelDigestWriter({
        ...work,
        llm,
        onUngrounded: (count) => {
          refused += count;
        },
      }),
      refusedNumbers: () => refused,
      usage: () => usage,
      modelCalls: () => calls,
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
    /** Default: the suite's own dataset. */
    dataset: { type: 'string' },
    /** The routing suite's teams. */
    teams: { type: 'string', default: join('eval', 'datasets', 'routing-teams-v1.json') },
    yes: { type: 'boolean', default: false },
  },
});

function fail(message: string): never {
  console.error(message);
  process.exit(1);
}

if (!Object.hasOwn(SUITES, values.suite))
  fail(`Unknown suite "${values.suite}". Known: ${Object.keys(SUITES).join(', ')}`);
const suite = values.suite as Suite;
const makeTarget = TARGETS[values.target];
if (!makeTarget)
  fail(`Unknown target "${values.target}". Known: ${Object.keys(TARGETS).join(', ')}`);
const split = values.split as Split | 'all';
if (split !== 'all' && !SPLITS.includes(split))
  fail(`Unknown split "${values.split}". Known: tune, test, all`);

const target = makeTarget(suite);
const datasetFile = values.dataset ?? SUITES[suite].dataset;
const date = new Date().toISOString().slice(0, 10);
// The dataset's name (e.g. classification-photos-v1) is part of the result's file
// name, so two datasets never overwrite each other.
const base = join(
  AI_ROOT,
  'eval',
  'results',
  `${date}-${target.name}-${target.promptVersion}-${basename(datasetFile, '.jsonl')}-${split}`,
);
const described = {
  date,
  split,
  includesTestSplit: split !== 'tune',
  target: { name: target.name, model: target.model, promptVersion: target.promptVersion },
};

/** Says what a run will cost at most and, for a live model, waits for a "yes". */
async function confirm(calls: number): Promise<void> {
  const estimate = target.live ? calls * SUITES[suite].costPerCallUsd : 0;
  console.log(
    `up to ${calls} calls to ${target.name}; estimated cost $${estimate.toFixed(2)} at most`,
  );
  if (!target.live || values.yes) return;
  const prompt = createInterface({ input: process.stdin, output: process.stdout });
  const answer = await prompt.question('This calls a paid model. Type "yes" to run: ');
  prompt.close();
  if (answer.trim().toLowerCase() !== 'yes') fail('Not run.');
}

async function write(
  result: EvalResult | RoutingResult | DigestResult,
  markdown: string,
): Promise<void> {
  await mkdir(dirname(base), { recursive: true });
  await writeFile(`${base}.json`, `${JSON.stringify(result, null, 2)}\n`);
  await writeFile(`${base}.md`, markdown);
  console.log(`written: ${relative(AI_ROOT, base)}.json and .md`);
}

if (suite === 'routing') {
  const dataset = parseRoutingDataset(
    await readFile(join(AI_ROOT, datasetFile), 'utf8'),
    await readFile(join(AI_ROOT, values.teams), 'utf8'),
    datasetFile,
  );
  const cases = dataset.cases.filter((item) => split === 'all' || item.split === split);
  if (cases.length === 0) fail(`No cases in the ${split} split of ${datasetFile}`);
  // The other cases are settled by the teams' category lists and cost nothing.
  await confirm(cases.filter((item) => !item.decidedByRule).length);

  const results = await runRouting(cases, target.engine);
  const result: RoutingResult = {
    suite,
    ...described,
    dataset: { file: datasetFile, sha256: dataset.sha256 },
    scores: scoreRouting(results),
    usage: target.usage(),
    modelCalls: target.modelCalls(),
    cases: results,
  };
  const { scores } = result;
  console.log(
    [
      `right team ${scores.right}/${scores.cases}`,
      `needing a judgement ${scores.needingJudgement.right}/${scores.needingJudgement.cases}`,
      `wrong team ${scores.outcomes.wrong_team}`,
      `no answer ${scores.outcomes.no_answer}`,
      `model calls ${result.modelCalls}`,
    ].join(' | '),
  );
  await write(result, routingMarkdown(result));
} else if (suite === 'digest') {
  const dataset = parseDigestDataset(
    await readFile(join(AI_ROOT, datasetFile), 'utf8'),
    datasetFile,
  );
  const cases = dataset.cases.filter((item) => split === 'all' || item.split === split);
  if (cases.length === 0) fail(`No cases in the ${split} split of ${datasetFile}`);
  await confirm(cases.length);

  const results = await runDigest(cases, target.digest, target.refusedNumbers);
  const result: DigestResult = {
    suite,
    ...described,
    dataset: { file: datasetFile, sha256: dataset.sha256 },
    scores: scoreDigest(results),
    usage: target.usage(),
    modelCalls: target.modelCalls(),
    cases: results,
  };
  const { scores } = result;
  console.log(
    [
      `answered ${scores.outcomes.written}/${scores.cases}`,
      `refused for a number ${scores.outcomes.refused}`,
      `no answer ${scores.outcomes.no_answer}`,
      `all three languages ${scores.inAllLanguages}/${scores.outcomes.written}`,
      `totals stated ${scores.totals.stated}/${scores.totals.toState}`,
      `model calls ${result.modelCalls}`,
    ].join(' | '),
  );
  await write(result, digestMarkdown(result));
} else {
  const dataset = await loadDataset(join(AI_ROOT, datasetFile));
  const cases = casesOf(dataset, split);
  if (cases.length === 0) fail(`No cases in the ${split} split of ${datasetFile}`);
  await confirm(cases.length);

  const results = await runClassification(cases, target.engine);
  const result: EvalResult = {
    suite,
    ...described,
    dataset: { file: datasetFile, sha256: dataset.sha256 },
    scores: scoreClassification(results),
    usage: target.usage(),
    cases: results,
  };
  const { scores } = result;
  console.log(
    [
      `category macro-F1 ${scores.category.macroF1.toFixed(3)}`,
      `accuracy ${(scores.category.accuracy * 100).toFixed(1)}%`,
      `real issues kept ${scores.validity.keptAsValid}/${scores.validity.realIssues}`,
      `errors ${scores.errors}`,
      `outside contract ${scores.schemaFailures}`,
      `lifted to the top ${scores.hazards.floor.reached}/${scores.hazards.compared}`,
    ].join(' | '),
  );
  await write(result, toMarkdown(result));
}
