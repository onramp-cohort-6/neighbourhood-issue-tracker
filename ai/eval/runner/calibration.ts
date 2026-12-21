import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { dirname, join, relative } from 'node:path';
import { fileURLToPath } from 'node:url';
import { REVIEW_THRESHOLDS, confidencePoints } from './classification.js';
import { reliabilityBands, reviewThresholds } from './metrics.js';
import { confidenceSection, type EvalResult } from './report.js';

/**
 * CONFIDENCE ACROSS SEVERAL RUNS
 *
 *   pnpm eval:calibration eval/results/<run>.json [more runs ...]
 *
 * One classification run on a small dataset has too few answers to say anything
 * about the confidence. This pools the answers of several recorded runs (the photo
 * set and the text-only set, say) into one reliability table and one table of
 * review thresholds. It calls no model and costs nothing: it reads result files.
 *
 * Runs of different models or prompt versions are refused: their confidences are
 * not the same instrument.
 */
const AI_ROOT = join(dirname(fileURLToPath(import.meta.url)), '..', '..');

function fail(message: string): never {
  console.error(message);
  process.exit(1);
}

const files = process.argv.slice(2);
if (files.length === 0) fail('Give at least one classification result file (.json).');

const runs: EvalResult[] = [];
for (const file of files) {
  const run = JSON.parse(await readFile(join(AI_ROOT, file), 'utf8')) as EvalResult;
  if (run.suite !== 'classification') fail(`${file} is not a classification result.`);
  runs.push(run);
}

const [first] = runs as [EvalResult, ...EvalResult[]];
const sameInstrument = runs.every(
  (run) =>
    run.target.name === first.target.name &&
    run.target.promptVersion === first.target.promptVersion,
);
if (!sameInstrument) fail('These runs are of different models or prompt versions.');

const points = runs.flatMap((run) => confidencePoints(run.cases));
if (points.length === 0)
  fail('No case in these runs carries a confidence. Runs made before 2026-12-21 do not.');

const calibration = {
  points: points.length,
  bands: reliabilityBands(points),
  thresholds: reviewThresholds(points, REVIEW_THRESHOLDS),
};
const date = new Date().toISOString().slice(0, 10);
const includesTestSplit = runs.some((run) => run.includesTestSplit);
const result = {
  suite: 'calibration',
  date,
  target: first.target,
  includesTestSplit,
  runs: runs.map((run, index) => ({
    file: files[index],
    dataset: run.dataset,
    split: run.split,
    date: run.date,
    cases: run.cases.length,
  })),
  calibration,
};

const markdown = [
  `# Confidence: ${first.target.name}, prompt ${first.target.promptVersion}, ${date}`,
  '',
  includesTestSplit
    ? '**This includes a test split.** Do not use it to change prompts or thresholds.'
    : 'Tuning splits only: free to use while choosing a threshold.',
  '',
  'Pooled from:',
  '',
  ...result.runs.map(
    (run) =>
      `- ${run.file} (${run.dataset.file}, ${run.split} split, ${run.cases} cases, run on ${run.date})`,
  ),
  '',
  ...confidenceSection(calibration),
  '',
].join('\n');

const base = join(
  AI_ROOT,
  'eval',
  'results',
  `${date}-${first.target.name}-${first.target.promptVersion}-calibration`,
);
await mkdir(dirname(base), { recursive: true });
await writeFile(`${base}.json`, `${JSON.stringify(result, null, 2)}\n`);
await writeFile(`${base}.md`, markdown);
console.log(markdown);
console.log(`written: ${relative(AI_ROOT, base)}.json and .md`);
