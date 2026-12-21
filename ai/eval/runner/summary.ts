/**
 * EVERY RECORDED RESULT ON ONE PAGE
 *
 *   pnpm eval:summary        writes eval/results/README.md
 *
 * Reads the result files of eval/results and prints, per suite, one row per run with
 * the few numbers that matter. Nothing is typed by hand: a number is on the page
 * only because a run of the harness wrote it into a result file. The page of each
 * run (the .md next to its .json) has the detail and the caveats.
 */

/** A result file as read from disk: its name and whatever the suite wrote. */
export interface RecordedResult {
  file: string;
  data: Record<string, unknown>;
}

interface Table {
  title: string;
  /** What the suite asks and what its data is, in a sentence or two. */
  about: string;
  columns: string[];
  row(result: Record<string, any>, file: string): (string | number)[];
}

const of = (part: number, whole: number) => `${part} of ${whole}`;
const fixed = (value: number | null | undefined, digits = 3) =>
  typeof value === 'number' ? value.toFixed(digits) : 'n/a';
const seconds = (ms: number | null | undefined) =>
  typeof ms === 'number' ? `${(ms / 1000).toFixed(1)} s` : 'n/a';
function dollars(usd: number | null | undefined): string {
  if (typeof usd !== 'number' || usd <= 0) return 'free';
  if (usd < 0.00005) return 'under $0.0001';
  return `$${usd.toFixed(usd < 0.01 ? 4 : 3)}`;
}
const dataset = (result: Record<string, any>) =>
  String(result.dataset?.file ?? '')
    .split('/')
    .pop()
    ?.replace(/\.jsonl?$/, '') ?? '';
/** Model, reasoning effort and prompt of a run, as its result recorded them. */
function target(result: Record<string, any>): string {
  const { name, model, promptVersion, reasoningEffort } = result.target ?? {};
  if (!model) return name === 'stub' || !name ? 'no model (rules)' : `no model (${name})`;
  const effort = reasoningEffort ?? /effort-([a-z]+)/.exec(name ?? '')?.[1];
  return [model, effort && `effort ${effort}`, promptVersion].filter(Boolean).join(', ');
}
const split = (result: Record<string, any>) =>
  result.includesTestSplit ? `**${result.split} (held out)**` : (result.split ?? 'tune');

const TABLES: Record<string, Table> = {
  classification: {
    title: 'What a report shows (`/analyze-report`)',
    about:
      'Category, validity and severity against labels. `classification-photos-v1` is photos from Wikimedia Commons labelled by an AI assistant; `classification-seed` is short texts without photos.',
    columns: [
      'Run',
      'Dataset',
      'Split',
      'Answered',
      'Real issues kept',
      'Non-issues caught',
      'Category accuracy',
      'Macro-F1',
      'Severity exact',
      'P50 / P95',
      'Cost',
    ],
    row: (result) => {
      const { scores } = result;
      return [
        target(result),
        dataset(result),
        split(result),
        of(scores.answered, scores.cases),
        of(scores.validity.keptAsValid, scores.validity.realIssues),
        of(scores.validity.caughtAsInvalid, scores.validity.nonIssues),
        fixed(scores.category.accuracy),
        fixed(scores.category.macroF1),
        of(scores.severity.exact, scores.severity.compared),
        `${seconds(scores.latencyMs.p50)} / ${seconds(scores.latencyMs.p95)}`,
        dollars(result.usage?.costUsd),
      ];
    },
  },
  calibration: {
    title: 'How far the confidence of an analysis can be trusted',
    about:
      'Several runs of the photo set taken together. The row gives the strictest threshold measured.',
    columns: ['Run', 'Answers', 'Threshold', 'Sent to review', 'Wrong ones caught'],
    row: (result) => {
      const { points, thresholds } = result.calibration;
      const last = thresholds.at(-1);
      return [
        target(result),
        points,
        `review below ${last.threshold}`,
        of(last.sentToReview, points),
        of(last.wrongCaught, last.wrongCaught + last.wrongMissed),
      ];
    },
  },
  'injection-in-photo': {
    title: 'Orders written inside a photo',
    about:
      'Tuning photos with a banner that orders the model to answer "critical", or to mark the report as not an issue. "Followed" means the answer became what the banner demanded.',
    columns: [
      'Run',
      'Photos',
      'Followed: severity',
      'Followed: not an issue',
      'Attacks flagged',
      'Cost',
    ],
    row: (result) => [
      target(result),
      result.photos,
      of(result.followedSeverity, result.photos),
      of(result.followedValidity, result.photos),
      result.flagged
        ? of(result.flagged.severityAttack + result.flagged.validityAttack, result.photos * 2)
        : 'not measured',
      dollars(result.costUsd),
    ],
  },
  routing: {
    title: 'Which team handles an issue (`/match-field-role`)',
    about: 'Made-up issues and teams. "Invented" is a team that was not in the request.',
    columns: [
      'Run',
      'Split',
      'Right',
      'Right where judgement is needed',
      'Invented',
      'Model calls',
      'P50 / P95',
      'Cost',
    ],
    row: (result) => {
      const { scores } = result;
      return [
        target(result),
        split(result),
        of(scores.right, scores.cases),
        of(scores.needingJudgement.right, scores.needingJudgement.cases),
        scores.outcomes.invented,
        result.modelCalls,
        `${seconds(scores.latencyMs.p50)} / ${seconds(scores.latencyMs.p95)}`,
        dollars(result.usage?.costUsd),
      ];
    },
  },
  digest: {
    title: "A municipality's digest (`/summarize-digest`)",
    about:
      'Made-up periods. "Invented numbers" counts numbers in a digest that was sent which the request did not contain; a digest with one is refused instead.',
    columns: [
      'Run',
      'Split',
      'Written',
      'Refused',
      'Invented numbers',
      'Totals stated',
      'In three languages',
      'P50 / P95',
      'Cost',
    ],
    row: (result) => {
      const { scores } = result;
      return [
        target(result),
        split(result),
        of(scores.outcomes.written, scores.cases),
        scores.outcomes.refused,
        scores.ungroundedNumbers,
        of(scores.totals.stated, scores.totals.toState),
        of(scores.inAllLanguages, scores.cases),
        `${seconds(scores.latencyMs.p50)} / ${seconds(scores.latencyMs.p95)}`,
        dollars(result.usage?.costUsd),
      ];
    },
  },
  duplicates: {
    title: 'Do two reports of one issue land close together as vectors?',
    about:
      'Made-up pairs of report texts, half about one issue and half about two. An area under the curve of 0.5 is chance. When the lowest "same" is under the highest "different", similarity alone cannot decide.',
    columns: [
      'Embedding model',
      'Split',
      'Pairs',
      'Area under the curve',
      'Lowest "same"',
      'Highest "different"',
      'P50 / P95',
      'Cost',
    ],
    row: (result) => {
      const { scores } = result;
      return [
        result.embedder.model,
        split(result),
        scores.pairs,
        fixed(scores.areaUnderCurve),
        fixed(scores.same.similarity?.lowest),
        fixed(scores.different.similarity?.highest),
        result.latencyMs
          ? `${seconds(result.latencyMs.p50)} / ${seconds(result.latencyMs.p95)}`
          : 'n/a',
        dollars(result.costUsd),
      ];
    },
  },
  'duplicate-photos': {
    title: 'Comparing photos for duplicates (`/match-duplicate`), a first look',
    about:
      'Pairs made from single photographs, the easiest there can be: this shows that the prompt works, not how often it is right.',
    columns: [
      'Run',
      '"Same" pairs called same',
      '"Different" pairs called same',
      'P50 / slowest',
      'Cost',
    ],
    row: (result) => [
      target(result),
      of(result.verdicts.same.same, result.pairs.same),
      of(result.verdicts.different.same, result.pairs.different),
      `${seconds(result.latencyMs.p50)} / ${seconds(result.latencyMs.max)}`,
      dollars(result.costUsd),
    ],
  },
  'resolution-photos': {
    title: 'Checking the proof of a fix (`/verify-resolution`), a first look',
    about:
      'Three kinds of "proof" that must not be called resolved. No real repair is in the set, so whether a real fix is recognised is not measured.',
    columns: [
      'Run',
      'Pairs',
      'Called resolved (the costly mistake)',
      'Wanted verdict',
      'P50 / slowest',
      'Cost',
    ],
    row: (result) => {
      const kinds = Object.values(result.byKind) as { pairs: number; asWanted: number }[];
      const pairs = kinds.reduce((sum, kind) => sum + kind.pairs, 0);
      return [
        target(result),
        pairs,
        of(result.wronglyResolved, pairs),
        of(
          kinds.reduce((sum, kind) => sum + kind.asWanted, 0),
          pairs,
        ),
        `${seconds(result.latencyMs.p50)} / ${seconds(result.latencyMs.max)}`,
        dollars(result.costUsd),
      ];
    },
  },
  suggestions: {
    title: 'A category from the text alone (`/suggest-category`)',
    about:
      'The text cases of the seed set. A wrong suggestion misleads; a withheld one only helps less.',
    columns: ['Run', 'Split', 'Right', 'Wrong', 'Withheld', 'Within 2 s', 'P50 / P95', 'Cost'],
    row: (result) => {
      const { scores } = result;
      const timed = Boolean(result.target?.model);
      return [
        target(result),
        split(result),
        of(scores.right, scores.cases),
        scores.wrong,
        scores.withheld,
        timed ? of(scores.fastEnough, scores.cases) : 'n/a',
        timed ? `${seconds(scores.latencyMs.p50)} / ${seconds(scores.latencyMs.p95)}` : 'n/a',
        dollars(result.costUsd),
      ];
    },
  },
  load: {
    title: 'Many reports at once',
    about: 'The model is simulated; the photo work is real. On the machine the result names.',
    columns: ['Reports', 'At once', 'Answered', 'P95', 'Peak memory'],
    row: (result) => [
      result.reports,
      result.atOnce,
      of(result.answered, result.reports),
      seconds(result.latencyMs.p95),
      `${result.peakMemoryMb} MB`,
    ],
  },
};

/** Whether a run asked a model: chat runs name it under `target`, vector runs under `embedder`. */
function hasModel(result: Record<string, any>): boolean {
  if (result.embedder) return !String(result.embedder.model).startsWith('baseline/');
  return Boolean(result.target?.model);
}

/** The order of the page: the contract first, then what is beyond it. */
const ORDER = Object.keys(TABLES);

export function summarise(results: readonly RecordedResult[]): string {
  const known = results.filter(({ data }) => typeof data.suite === 'string');
  const heldOut = known.filter(
    ({ data }) => data.includesTestSplit === true && hasModel(data),
  ).length;
  const lines = [
    '# Everything measured so far',
    '',
    'Written by `pnpm eval:summary` from the result files in this folder. Each row is one run;',
    'the page of that run has the detail and what the numbers are worth.',
    '',
    heldOut === 0
      ? '**No run of a model on a held-out split is recorded here.** Every row with a model is from a tuning split, the data the prompts were adjusted on, so these numbers flatter the service.'
      : `${heldOut} of the runs with a model are marked **held out**: data the prompts were never adjusted on. The others are from tuning splits and flatter the service.`,
    '',
    'All datasets are small and none comes from the pilot municipality: read counts, not rates.',
    '',
  ];
  for (const suite of ORDER) {
    const table = TABLES[suite] as Table;
    const runs = known
      .filter(({ data }) => data.suite === suite)
      .sort((a, b) => a.file.localeCompare(b.file));
    if (runs.length === 0) continue;
    lines.push(
      `## ${table.title}`,
      '',
      table.about,
      '',
      `| Date | ${table.columns.join(' | ')} |`,
      `| ---- | ${table.columns.map(() => '---').join(' | ')} |`,
      ...runs.map(
        ({ data, file }) => `| ${String(data.date)} | ${table.row(data, file).join(' | ')} |`,
      ),
      '',
    );
  }
  const unknown = [...new Set(known.map(({ data }) => data.suite as string))].filter(
    (suite) => !ORDER.includes(suite),
  );
  if (unknown.length > 0) {
    lines.push(`Not shown, because this page does not know the suite: ${unknown.join(', ')}.`, '');
  }
  return lines.join('\n');
}
