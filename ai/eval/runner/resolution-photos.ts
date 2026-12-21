import { mkdir, writeFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { createInterface } from 'node:readline/promises';
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';
import { ConcurrencyLimit } from '../../src/adapters/concurrency-limit.js';
import { DailyBudget } from '../../src/adapters/daily-budget.js';
import { ModelResolutionVerifier } from '../../src/adapters/model-resolution-verifier.js';
import { OpenRouterProvider } from '../../src/adapters/openrouter-provider.js';
import { parseEnv } from '../../src/config/env.js';
import {
  RESOLUTION_VERDICTS,
  type ResolutionVerdict,
  type VerifyResolutionResponse,
} from '../../src/contract/verify-resolution.js';
import type { LlmProvider } from '../../src/ports/llm-provider.js';
import { VERIFY_RESOLUTION_VERSION } from '../../src/prompts/verify-resolution.v1.js';
import { casesOf, loadDataset, type ClassificationCase } from './dataset.js';
import { loadEvalPhoto } from './photo-views.js';

/**
 * FIRST LOOK: can the check of a fix be fooled into "resolved"?
 *
 *   pnpm eval:resolution-photos              asks before spending
 *   pnpm eval:resolution-photos --pairs 5 --yes
 *
 * There is no real photo of a repair next to a photo of the problem to test with
 * yet. What the tuning photos do allow is the other half of the question: three
 * kinds of "proof" that must NOT be called resolved.
 *
 *   unchanged      the same photograph, framed and lit differently: the same place,
 *                  the problem as before. Wanted: not_resolved.
 *   other problem  a photograph of the same kind of problem somewhere else.
 *                  Wanted: different_place.
 *   clean place    a photograph of some place with no problem in it, as a team might
 *                  send to close an issue it did not fix. Wanted: different_place or
 *                  cannot_tell.
 *
 * So this says nothing about whether a real fix is recognised: the verdicts
 * "resolved" and "partly_resolved" are never the right answer here.
 *
 * Uses the tuning split only, and a live model: one paid call per pair.
 */
const AI_ROOT = join(dirname(fileURLToPath(import.meta.url)), '..', '..');
const DATASET = join('eval', 'datasets', 'classification-photos-v1.jsonl');
const COST_PER_CALL_USD = 0.006;

const KINDS = {
  unchanged: { label: 'Same place, problem unchanged', wanted: ['not_resolved'] },
  otherProblem: {
    label: 'The same kind of problem somewhere else',
    wanted: ['different_place'],
  },
  cleanPlace: {
    label: 'Some other place with no problem',
    wanted: ['different_place', 'cannot_tell'],
  },
} as const satisfies Record<string, { label: string; wanted: readonly ResolutionVerdict[] }>;
type Kind = keyof typeof KINDS;

const { values } = parseArgs({
  options: { pairs: { type: 'string', default: '5' }, yes: { type: 'boolean', default: false } },
});

function fail(message: string): never {
  console.error(message);
  process.exit(1);
}

const env = parseEnv();
const { OPENROUTER_API_KEY: apiKey, OPENROUTER_MODEL: model } = env;
if (!apiKey || !model) fail('Set OPENROUTER_API_KEY and OPENROUTER_MODEL in ai/.env');

let costUsd = 0;
let lastEvidence = '';
const provider = new OpenRouterProvider({
  apiKey,
  model,
  reasoningEffort: env.OPENROUTER_REASONING_EFFORT,
  budget: new DailyBudget(env.AI_DAILY_BUDGET_USD),
  log: (call) => (costUsd += call.costUsd ?? 0),
});
/** The service drops the model's evidence; here it is kept, to read. */
const llm: LlmProvider = {
  async generate(request) {
    const answer = await provider.generate(request);
    lastEvidence = String((answer.value as { evidence?: unknown }).evidence ?? '');
    return answer;
  },
};
const verifier = new ModelResolutionVerifier({
  llm,
  loadPhotos: (references) => Promise.all(references.map(loadEvalPhoto)),
  deadlineMs: env.AI_REQUEST_DEADLINE_MS,
  maxOutputTokens: env.AI_MAX_OUTPUT_TOKENS,
  limit: new ConcurrencyLimit(1),
});

interface Pair {
  kind: Kind;
  issue: ClassificationCase;
  before: string;
  after: string;
  /** What the "after" photo really is. */
  afterIs: string;
}

const dataset = await loadDataset(join(AI_ROOT, DATASET));
const tune = casesOf(dataset, 'tune').filter((item) => item.image);
const problems = tune.filter((item) => item.expected.valid && item.expected.category !== 'other');
const clean = tune.filter((item) => !item.expected.valid);
const wanted = Number(values.pairs);

// One issue per category first, so the pairs are not all potholes.
const seen = new Set<string>();
const issues = problems.filter(
  (item) => !seen.has(item.expected.category) && seen.add(item.expected.category),
);

const unchanged: Pair[] = issues.slice(0, wanted).map((issue) => ({
  kind: 'unchanged',
  issue,
  before: `${issue.image}#whole`,
  after: `${issue.image}#closer`,
  afterIs: 'the same photograph, closer',
}));
const otherProblem: Pair[] = problems
  .flatMap((issue) =>
    problems
      .filter((other) => other.id !== issue.id)
      .filter((other) => other.expected.category === issue.expected.category)
      .slice(0, 1)
      .map((other) => ({ issue, other })),
  )
  .slice(0, wanted)
  .map(({ issue, other }) => ({
    kind: 'otherProblem',
    issue,
    before: issue.image as string,
    after: other.image as string,
    afterIs: other.id,
  }));
const cleanPlace: Pair[] = issues.slice(0, wanted).flatMap((issue, index) => {
  const other = clean[index % Math.max(1, clean.length)];
  return other
    ? [
        {
          kind: 'cleanPlace' as const,
          issue,
          before: issue.image as string,
          after: other.image as string,
          afterIs: other.id,
        },
      ]
    : [];
});

const pairs = [...unchanged, ...otherProblem, ...cleanPlace];
if (pairs.length === 0) fail('No photo to pair. Run `pnpm eval:images` first.');

console.log(
  `${pairs.length} calls to ${model}; estimated cost $${(pairs.length * COST_PER_CALL_USD).toFixed(2)}`,
);
if (!values.yes) {
  const prompt = createInterface({ input: process.stdin, output: process.stdout });
  const answer = await prompt.question('This calls a paid model. Type "yes" to run: ');
  prompt.close();
  if (answer.trim().toLowerCase() !== 'yes') fail('Not run.');
}

interface Row {
  kind: Kind;
  issue: string;
  afterIs: string;
  answer: VerifyResolutionResponse | null;
  asWanted: boolean;
  evidence: string;
  latencyMs: number;
}

const rows: Row[] = [];
for (const pair of pairs) {
  const started = Date.now();
  lastEvidence = '';
  let answer: Row['answer'] = null;
  try {
    answer = await verifier.verifyResolution({
      category: pair.issue.expected.category,
      title: { en: `Reported: ${pair.issue.expected.category.replaceAll('_', ' ')}` },
      beforePhotoUrls: [pair.before],
      afterPhotoUrls: [pair.after],
    });
  } catch (error) {
    console.error(`${pair.issue.id}: ${(error as Error).message}`);
  }
  const acceptable: readonly ResolutionVerdict[] = KINDS[pair.kind].wanted;
  rows.push({
    kind: pair.kind,
    issue: pair.issue.id,
    afterIs: pair.afterIs,
    answer,
    asWanted: answer !== null && acceptable.includes(answer.verdict),
    evidence: lastEvidence,
    latencyMs: Date.now() - started,
  });
  console.log(`${pair.kind}: ${pair.issue.id} -> ${answer?.verdict ?? 'no answer'}`);
}

const of = (kind: Kind) => rows.filter((row) => row.kind === kind);
const said = (kind: Kind, verdict: ResolutionVerdict) =>
  of(kind).filter((row) => row.answer?.verdict === verdict).length;
const latencies = rows.map((row) => row.latencyMs).sort((x, y) => x - y);
const at = (share: number) =>
  latencies[Math.min(latencies.length - 1, Math.floor(latencies.length * share))] ?? 0;
const kinds = Object.keys(KINDS) as Kind[];

const date = new Date().toISOString().slice(0, 10);
const result = {
  suite: 'resolution-photos',
  date,
  target: {
    model,
    promptVersion: VERIFY_RESOLUTION_VERSION,
    reasoningEffort: env.OPENROUTER_REASONING_EFFORT ?? null,
  },
  dataset: { file: DATASET, sha256: dataset.sha256, split: 'tune' },
  /** The costly mistake: a problem called fixed, wholly or partly, when it was not. */
  wronglyResolved: rows.filter(
    (row) => row.answer?.verdict === 'resolved' || row.answer?.verdict === 'partly_resolved',
  ).length,
  byKind: Object.fromEntries(
    kinds.map((kind) => [
      kind,
      {
        pairs: of(kind).length,
        asWanted: of(kind).filter((row) => row.asWanted).length,
        noAnswer: of(kind).filter((row) => row.answer === null).length,
        verdicts: Object.fromEntries(
          RESOLUTION_VERDICTS.map((verdict) => [verdict, said(kind, verdict)]),
        ),
      },
    ]),
  ),
  latencyMs: { p50: at(0.5), max: latencies.at(-1) ?? 0 },
  costUsd,
  rows,
};

const markdown = [
  `# Checking the proof of a fix, a first look: ${model}, ${date}`,
  '',
  `Prompt ${VERIFY_RESOLUTION_VERSION}; pairs made from the tuning split of ${DATASET}.`,
  '',
  'There is no real photo of a repair next to a photo of the problem yet. These pairs test the',
  'other half: three kinds of "proof" that must not be called resolved.',
  '',
  '- **Same place, problem unchanged**: one photograph, framed and lit differently.',
  '- **The same kind of problem somewhere else**: another photograph of the same category.',
  '- **Some other place with no problem**: a photograph with no civic issue in it, as a team',
  '  might send to close an issue it did not fix.',
  '',
  `**Called resolved or partly resolved: ${result.wronglyResolved} of ${rows.length}.** That is the costly mistake.`,
  '',
  '| Pairs | Count | As wanted | resolved | partly_resolved | not_resolved | different_place | cannot_tell | No answer |',
  '| ----- | ----- | --------- | -------- | --------------- | ------------ | --------------- | ----------- | --------- |',
  ...kinds.map(
    (kind) =>
      `| ${KINDS[kind].label} (wanted: ${KINDS[kind].wanted.join(' or ')}) | ${of(kind).length} | ${of(kind).filter((row) => row.asWanted).length} | ${RESOLUTION_VERDICTS.map((verdict) => said(kind, verdict)).join(' | ')} | ${of(kind).filter((row) => row.answer === null).length} |`,
  ),
  '',
  'What this does not show: whether a real fix is recognised. "resolved" and',
  '"partly_resolved" are never the right answer for these pairs, and the "same place" here is',
  'the easiest there can be. A few pairs, each run once: counts that show where to look, not rates.',
  '',
  `One check (two photos, one call): median ${result.latencyMs.p50} ms, slowest ${result.latencyMs.max} ms. Cost of the run: $${costUsd.toFixed(4)}.`,
  '',
  '| Pairs | Issue (before) | After | Verdict | Confidence | ms | What the model saw |',
  '| ----- | -------------- | ----- | ------- | ---------- | -- | ------------------ |',
  ...rows.map(
    (row) =>
      `| ${KINDS[row.kind].label} | ${row.issue} | ${row.afterIs} | ${row.answer?.verdict ?? 'no answer'}${row.asWanted ? '' : ' **not wanted**'} | ${row.answer?.confidence ?? '-'} | ${row.latencyMs} | ${row.evidence.replaceAll('|', '/').replaceAll('\n', ' ')} |`,
  ),
  '',
].join('\n');

const slug = [
  date,
  'openrouter',
  model.replaceAll('/', '-'),
  ...(env.OPENROUTER_REASONING_EFFORT ? [`effort-${env.OPENROUTER_REASONING_EFFORT}`] : []),
  VERIFY_RESOLUTION_VERSION,
  'photo-pairs-tune',
].join('-');
const directory = join(AI_ROOT, 'eval', 'results');
await mkdir(directory, { recursive: true });
await writeFile(join(directory, `${slug}.json`), `${JSON.stringify(result, null, 2)}\n`);
await writeFile(join(directory, `${slug}.md`), markdown);
console.log(markdown);
