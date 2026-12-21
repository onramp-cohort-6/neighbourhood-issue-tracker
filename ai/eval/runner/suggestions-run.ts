import { mkdir, writeFile } from 'node:fs/promises';
import { basename, dirname, join, relative } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';
import {
  KeywordCategorySuggester,
  ModelCategorySuggester,
} from '../../src/adapters/category-suggesters.js';
import { ConcurrencyLimit } from '../../src/adapters/concurrency-limit.js';
import { DailyBudget } from '../../src/adapters/daily-budget.js';
import { OpenRouterProvider } from '../../src/adapters/openrouter-provider.js';
import { parseEnv } from '../../src/config/env.js';
import type { CategorySuggester } from '../../src/ports/category-suggester.js';
import { SUGGEST_CATEGORY_VERSION } from '../../src/prompts/suggest-category.v1.js';
import { SPLITS, casesOf, loadDataset, type Split } from './dataset.js';
import {
  runSuggestions,
  scoreSuggestions,
  suggestionsMarkdown,
  type SuggestionsResult,
} from './suggestions.js';

/**
 * RUNS THE SUGGESTIONS SUITE
 *
 *   pnpm eval:suggestions                              the keyword rules: free
 *   pnpm eval:suggestions --target openrouter --yes    the model of ai/.env
 *   pnpm eval:suggestions --split test                 the held-out split: final numbers only
 */
const AI_ROOT = join(dirname(fileURLToPath(import.meta.url)), '..', '..');
/** Above what a short text-only call cost on 2026-12-21. */
const COST_PER_CASE_USD = 0.001;

function fail(message: string): never {
  console.error(message);
  process.exit(1);
}

const { values } = parseArgs({
  options: {
    target: { type: 'string', default: 'stub' },
    split: { type: 'string', default: 'tune' },
    dataset: { type: 'string', default: join('eval', 'datasets', 'classification-seed.jsonl') },
    yes: { type: 'boolean', default: false },
  },
});

const split = values.split as Split | 'all';
if (split !== 'all' && !SPLITS.includes(split))
  fail(`Unknown split "${values.split}". Known: tune, test, all`);
if (values.target !== 'stub' && values.target !== 'openrouter')
  fail(`Unknown target "${values.target}". Known: stub, openrouter`);

const env = parseEnv();
let costUsd = 0;
let suggester: CategorySuggester;
let target: SuggestionsResult['target'];
if (values.target === 'stub') {
  suggester = new KeywordCategorySuggester();
  target = { name: 'keywords', model: null, promptVersion: null };
} else {
  const { OPENROUTER_API_KEY: apiKey, OPENROUTER_MODEL: model } = env;
  if (!apiKey || !model) fail('Set OPENROUTER_API_KEY and OPENROUTER_MODEL in ai/.env');
  suggester = new ModelCategorySuggester({
    llm: new OpenRouterProvider({
      apiKey,
      model,
      reasoningEffort: env.OPENROUTER_REASONING_EFFORT,
      budget: new DailyBudget(env.AI_DAILY_BUDGET_USD),
      log: (call) => (costUsd += call.costUsd ?? 0),
    }),
    deadlineMs: env.AI_REQUEST_DEADLINE_MS,
    maxOutputTokens: env.AI_MAX_OUTPUT_TOKENS,
    limit: new ConcurrencyLimit(1),
  });
  target = {
    name: [
      'openrouter',
      model.replaceAll('/', '-'),
      ...(env.OPENROUTER_REASONING_EFFORT ? [`effort-${env.OPENROUTER_REASONING_EFFORT}`] : []),
      SUGGEST_CATEGORY_VERSION,
    ].join('-'),
    model,
    promptVersion: SUGGEST_CATEGORY_VERSION,
  };
}
const live = target.model !== null;

const dataset = await loadDataset(join(AI_ROOT, values.dataset));
const cases = casesOf(dataset, split).filter((item) => item.description);
if (cases.length === 0) fail(`No text case in the ${split} split of ${values.dataset}`);

console.log(
  `${cases.length} texts to ${target.model ?? 'the keyword rules'}; estimated cost $${(live ? cases.length * COST_PER_CASE_USD : 0).toFixed(3)} at most`,
);
if (live && !values.yes) fail('This calls a paid model. Run again with --yes.');

const rows = await runSuggestions(cases, suggester);
const date = new Date().toISOString().slice(0, 10);
const result: SuggestionsResult = {
  suite: 'suggestions',
  date,
  split,
  includesTestSplit: split !== 'tune',
  target,
  dataset: { file: values.dataset, sha256: dataset.sha256 },
  scores: scoreSuggestions(rows),
  costUsd,
  cases: rows,
};

const base = join(
  AI_ROOT,
  'eval',
  'results',
  `${date}-${target.name}-suggestions-${basename(values.dataset, '.jsonl')}-${split}`,
);
await mkdir(dirname(base), { recursive: true });
await writeFile(`${base}.json`, `${JSON.stringify(result, null, 2)}\n`);
await writeFile(`${base}.md`, suggestionsMarkdown(result));
console.log(suggestionsMarkdown(result));
console.log(`written: ${relative(AI_ROOT, base)}.json and .md`);
