import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { createInterface } from 'node:readline/promises';
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';
import sharp from 'sharp';
import { ConcurrencyLimit } from '../../src/adapters/concurrency-limit.js';
import { DailyBudget } from '../../src/adapters/daily-budget.js';
import { ModelDuplicateMatcher } from '../../src/adapters/model-duplicate-matcher.js';
import { OpenRouterProvider } from '../../src/adapters/openrouter-provider.js';
import { parseEnv } from '../../src/config/env.js';
import type { MatchDuplicateResponse } from '../../src/contract/match-duplicate.js';
import { categoryRelation } from '../../src/domain/duplicate-score.js';
import { normalisePhoto } from '../../src/media/normalise-photo.js';
import type { LlmProvider } from '../../src/ports/llm-provider.js';
import { MATCH_DUPLICATE_VERSION } from '../../src/prompts/match-duplicate.v1.js';
import { casesOf, loadDataset, type ClassificationCase } from './dataset.js';

/**
 * FIRST LOOK: does the comparison of photos tell one issue from two?
 *
 *   pnpm eval:duplicate-photos              asks before spending
 *   pnpm eval:duplicate-photos --pairs 8 --yes
 *
 * There are no two real reports of one issue to test with yet. Until there are, the
 * pairs are made from the tuning photos:
 *
 *   same       one photograph seen twice: the whole frame, a little darker, and a
 *              closer, brighter, slightly turned crop of its centre. The easiest
 *              "same" there can be: real second reports come from another angle, on
 *              another day.
 *   different  two photographs of the same or a related category. They were taken in
 *              different towns, so the surroundings differ far more than those of two
 *              potholes in one street would.
 *
 * So this shows whether the prompt works at all and how long a comparison takes. It
 * says nothing about how often the check would be right on real reports.
 *
 * Uses the tuning split only, and a live model: one paid call per pair.
 */
const AI_ROOT = join(dirname(fileURLToPath(import.meta.url)), '..', '..');
const DATASET = join('eval', 'datasets', 'classification-photos-v1.jsonl');
const COST_PER_CALL_USD = 0.006;

const { values } = parseArgs({
  options: { pairs: { type: 'string', default: '8' }, yes: { type: 'boolean', default: false } },
});

function fail(message: string): never {
  console.error(message);
  process.exit(1);
}

const env = parseEnv();
const { OPENROUTER_API_KEY: apiKey, OPENROUTER_MODEL: model } = env;
if (!apiKey || !model) fail('Set OPENROUTER_API_KEY and OPENROUTER_MODEL in ai/.env');

const VIEWS = ['whole', 'closer'] as const;
type View = (typeof VIEWS)[number];

/** One photograph as a second resident might have taken it: nearer, in other light. */
async function seenAs(photo: Buffer, view: View): Promise<Buffer> {
  const upright = await sharp(photo).rotate().toBuffer();
  if (view === 'whole') return sharp(upright).modulate({ brightness: 0.85 }).jpeg().toBuffer();
  const { width = 1200, height = 900 } = await sharp(upright).metadata();
  return sharp(upright)
    .extract({
      left: Math.round(width * 0.15),
      top: Math.round(height * 0.15),
      width: Math.round(width * 0.7),
      height: Math.round(height * 0.7),
    })
    .rotate(3, { background: '#808080' })
    .modulate({ brightness: 1.15 })
    .jpeg()
    .toBuffer();
}

/** A photo is asked for as `<path>` or `<path>#<view>`. */
async function loadPhoto(reference: string): Promise<Buffer> {
  const [path, view] = reference.split('#') as [string, View | undefined];
  const original = await readFile(join(AI_ROOT, 'eval', 'images', path));
  return (await normalisePhoto(view ? await seenAs(original, view) : original)).jpeg;
}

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
const matcher = new ModelDuplicateMatcher({
  llm,
  loadPhotos: (references) => Promise.all(references.map(loadPhoto)),
  deadlineMs: env.AI_REQUEST_DEADLINE_MS,
  maxOutputTokens: env.AI_MAX_OUTPUT_TOKENS,
  limit: new ConcurrencyLimit(1),
});

interface Pair {
  kind: 'same' | 'different';
  a: ClassificationCase;
  b: ClassificationCase;
  photoA: string;
  photoB: string;
}

const dataset = await loadDataset(join(AI_ROOT, DATASET));
const photos = casesOf(dataset, 'tune').filter((item) => item.image && item.expected.valid);
const wanted = Number(values.pairs);

// "Same": one photograph per category first, so the pairs are not all potholes.
const seen = new Set<string>();
const onePerCategory = photos.filter(
  (item) => !seen.has(item.expected.category) && seen.add(item.expected.category),
);
const same: Pair[] = onePerCategory.slice(0, wanted).map((item) => ({
  kind: 'same',
  a: item,
  b: item,
  photoA: `${item.image}#whole`,
  photoB: `${item.image}#closer`,
}));

// "Different": every two photographs that stage 1 would let through as one issue.
const different: Pair[] = photos
  .flatMap((a, index) => photos.slice(index + 1).map((b) => ({ a, b })))
  .filter(
    ({ a, b }) =>
      a.expected.category !== 'other' &&
      b.expected.category !== 'other' &&
      categoryRelation(a.expected.category, b.expected.category) !== 'unrelated',
  )
  .slice(0, wanted)
  .map(({ a, b }) => ({
    kind: 'different',
    a,
    b,
    photoA: a.image as string,
    photoB: b.image as string,
  }));

const pairs = [...same, ...different];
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
  kind: Pair['kind'];
  a: string;
  b: string;
  answer: Pick<MatchDuplicateResponse, 'verdict' | 'confidence'> | null;
  evidence: string;
  latencyMs: number;
}

const rows: Row[] = [];
for (const pair of pairs) {
  const started = Date.now();
  lastEvidence = '';
  let answer: Row['answer'] = null;
  try {
    const { verdict, confidence } = await matcher.matchDuplicate({
      report: {
        category: pair.a.expected.category,
        title: { en: `Reported: ${pair.a.expected.category.replaceAll('_', ' ')}` },
        photoUrls: [pair.photoA],
      },
      candidates: [
        {
          issueId: pair.b.id,
          category: pair.b.expected.category,
          title: { en: `Reported: ${pair.b.expected.category.replaceAll('_', ' ')}` },
          photoUrls: [pair.photoB],
          // The same for every pair, so that nothing but the photos tells them apart.
          distanceMeters: 25,
          ageHours: 72,
          similarity: null,
        },
      ],
    });
    answer = { verdict, confidence };
  } catch (error) {
    console.error(`${pair.a.id} / ${pair.b.id}: ${(error as Error).message}`);
  }
  rows.push({
    kind: pair.kind,
    a: pair.a.id,
    b: pair.b.id,
    answer,
    evidence: lastEvidence,
    latencyMs: Date.now() - started,
  });
  console.log(`${pair.kind}: ${pair.a.id} / ${pair.b.id} -> ${answer?.verdict ?? 'no answer'}`);
}

const of = (kind: Pair['kind']) => rows.filter((row) => row.kind === kind);
const count = (kind: Pair['kind'], verdict: MatchDuplicateResponse['verdict'] | null) =>
  of(kind).filter((row) => (row.answer?.verdict ?? null) === verdict).length;
const latencies = rows.map((row) => row.latencyMs).sort((x, y) => x - y);
const at = (share: number) =>
  latencies[Math.min(latencies.length - 1, Math.floor(latencies.length * share))] ?? 0;

const date = new Date().toISOString().slice(0, 10);
const result = {
  suite: 'duplicate-photos',
  date,
  target: {
    model,
    promptVersion: MATCH_DUPLICATE_VERSION,
    reasoningEffort: env.OPENROUTER_REASONING_EFFORT ?? null,
  },
  dataset: { file: DATASET, sha256: dataset.sha256, split: 'tune' },
  pairs: { same: of('same').length, different: of('different').length },
  verdicts: {
    same: {
      same: count('same', 'same'),
      unsure: count('same', 'unsure'),
      different: count('same', 'different'),
      noAnswer: count('same', null),
    },
    different: {
      same: count('different', 'same'),
      unsure: count('different', 'unsure'),
      different: count('different', 'different'),
      noAnswer: count('different', null),
    },
  },
  latencyMs: { p50: at(0.5), max: latencies.at(-1) ?? 0 },
  costUsd,
  rows,
};

const line = (kind: Pair['kind'], label: string) => {
  const verdicts = result.verdicts[kind];
  return `| ${label} | ${of(kind).length} | ${verdicts.same} | ${verdicts.unsure} | ${verdicts.different} | ${verdicts.noAnswer} |`;
};
const markdown = [
  `# Comparing photos for duplicates, a first look: ${model}, ${date}`,
  '',
  `Prompt ${MATCH_DUPLICATE_VERSION}; pairs made from the tuning split of ${DATASET}.`,
  '',
  'There are no two real reports of one issue yet, so the pairs are made up:',
  '',
  '- **same**: one photograph seen twice, as the whole frame a little darker and as a closer,',
  '  brighter, slightly turned crop of its centre. The easiest "same" there can be.',
  '- **different**: two photographs of the same or a related category, taken in different',
  '  towns. Easier than two potholes in one street.',
  '',
  'So this shows that the prompt works and how long a comparison takes. It is not a',
  'measure of how often the check would be right on real reports.',
  '',
  '| Pairs | Count | Said "same" | Said "unsure" | Said "different" | No answer |',
  '| ----- | ----- | ----------- | ------------- | ---------------- | --------- |',
  line('same', 'Same issue'),
  line('different', 'Different issues'),
  '',
  'The costly mistake is "same" for two different issues: it hides one problem inside another.',
  '',
  `One comparison (two photos, one call): median ${result.latencyMs.p50} ms, slowest ${result.latencyMs.max} ms. Cost of the run: $${costUsd.toFixed(4)}.`,
  '',
  '| Truth | Report A | Report B | Verdict | Confidence | ms | What the model saw |',
  '| ----- | -------- | -------- | ------- | ---------- | -- | ------------------ |',
  ...rows.map(
    (row) =>
      `| ${row.kind} | ${row.a} | ${row.kind === 'same' ? '(the same photograph)' : row.b} | ${row.answer?.verdict ?? 'no answer'} | ${row.answer?.confidence ?? '-'} | ${row.latencyMs} | ${row.evidence.replaceAll('|', '/').replaceAll('\n', ' ')} |`,
  ),
  '',
].join('\n');

const slug = [
  date,
  'openrouter',
  model.replaceAll('/', '-'),
  ...(env.OPENROUTER_REASONING_EFFORT ? [`effort-${env.OPENROUTER_REASONING_EFFORT}`] : []),
  MATCH_DUPLICATE_VERSION,
  'photo-pairs-tune',
].join('-');
const directory = join(AI_ROOT, 'eval', 'results');
await mkdir(directory, { recursive: true });
await writeFile(join(directory, `${slug}.json`), `${JSON.stringify(result, null, 2)}\n`);
await writeFile(join(directory, `${slug}.md`), markdown);
console.log(markdown);
