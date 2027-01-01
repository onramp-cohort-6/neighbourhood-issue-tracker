import type { CaseResult, ClassificationScores, HazardScores } from './classification.js';
import type { Split } from './dataset.js';

export interface Usage {
  inputTokens: number;
  outputTokens: number;
  costUsd: number;
}

/** Everything needed to interpret a number later: what ran, on which data, when. */
export interface EvalResult {
  suite: 'classification';
  date: string;
  split: Split | 'all';
  /** True when the test split was scored. Such a run must never guide prompt changes. */
  includesTestSplit: boolean;
  target: { name: string; model: string | null; promptVersion: string };
  dataset: { file: string; sha256: string };
  scores: ClassificationScores;
  usage: Usage;
  cases: CaseResult[];
}

const percent = (value: number) => `${(value * 100).toFixed(1)}%`;
const ofTotal = (part: number, whole: number) =>
  whole === 0 ? 'none' : `${part} of ${whole} (${percent(part / whole)})`;

/** The readable summary written next to the JSON result. */
export function toMarkdown(result: EvalResult): string {
  const { scores, target, dataset, usage } = result;
  const lines = [
    `# Classification: ${target.name}, ${result.split} split, ${result.date}`,
    '',
    result.includesTestSplit
      ? '**This run scored the test split.** Do not use it to change prompts or thresholds.'
      : 'Tuning split: free to use while changing prompts.',
    '',
    `- Engine: ${target.name}; model: ${target.model ?? 'none'}; prompt: ${target.promptVersion}`,
    `- Dataset: ${dataset.file} (sha256 ${dataset.sha256.slice(0, 12)})`,
    `- Cases: ${scores.cases}; answered: ${scores.answered}; errors: ${scores.errors}; answers outside the contract: ${scores.schemaFailures}`,
    '',
    '## Quality',
    '',
    '| Measure | Result |',
    '| ------- | ------ |',
    `| Category macro-F1 | ${scores.category.macroF1.toFixed(3)} |`,
    `| Category accuracy | ${percent(scores.category.accuracy)} |`,
    `| Real issues kept as valid | ${ofTotal(scores.validity.keptAsValid, scores.validity.realIssues)} |`,
    `| Non-issues caught | ${ofTotal(scores.validity.caughtAsInvalid, scores.validity.nonIssues)} |`,
    `| Severity exact | ${ofTotal(scores.severity.exact, scores.severity.compared)} |`,
    `| Severity within one level | ${ofTotal(scores.severity.withinOneLevel, scores.severity.compared)} |`,
    `| Critical issues recognised | ${ofTotal(scores.severity.criticalCaught, scores.severity.criticalExpected)} |`,
    '',
    '## Confidence',
    '',
    ...confidenceSection(scores.calibration),
    '',
    '## Hazards',
    '',
    ...hazardSection(scores.hazards),
    '',
    '## Per category',
    '',
    '| Category | Labelled | Predicted | Precision | Recall | F1 |',
    '| -------- | -------- | --------- | --------- | ------ | -- |',
    ...scores.category.perClass
      .filter((score) => score.support > 0 || score.predicted > 0)
      .map(
        (score) =>
          `| ${score.label} | ${score.support} | ${score.predicted} | ${score.precision.toFixed(2)} | ${score.recall.toFixed(2)} | ${score.f1.toFixed(2)} |`,
      ),
    '',
    '## Confusions',
    '',
    ...confusions(scores),
    '',
    '## Speed and cost',
    '',
    `- Latency: P50 ${scores.latencyMs.p50 ?? '-'} ms, P95 ${scores.latencyMs.p95 ?? '-'} ms`,
    `- Tokens: ${usage.inputTokens} in, ${usage.outputTokens} out`,
    `- Cost: $${usage.costUsd.toFixed(4)} in total, $${(scores.cases === 0 ? 0 : usage.costUsd / scores.cases).toFixed(5)} per case`,
    '',
  ];
  return lines.join('\n');
}

/**
 * Two tables: how often each band of stated confidence was right, and what each
 * "review below this confidence" rule would send to a person and catch.
 */
export function confidenceSection(calibration: ClassificationScores['calibration']): string[] {
  if (calibration.points === 0) return ['No answered case carries a confidence.'];
  const wrong = calibration.bands.reduce((sum, band) => sum + band.cases - band.correct, 0);
  return [
    `Over ${calibration.points} answered cases, of which ${wrong} wrong. An answer is right when a non-issue is rejected, or a real issue is kept and given its category.`,
    '',
    '| Stated confidence | Cases | Right | Share right | Mean confidence |',
    '| ----------------- | ----- | ----- | ----------- | --------------- |',
    ...calibration.bands.map(
      (band, index) =>
        `| ${band.from.toFixed(1)} to ${index === calibration.bands.length - 1 ? '' : 'under '}${band.to.toFixed(1)} | ${band.cases} | ${band.correct} | ${band.accuracy === null ? '-' : percent(band.accuracy)} | ${band.meanConfidence === null ? '-' : band.meanConfidence.toFixed(2)} |`,
    ),
    '',
    '| Review below | Sent to a person | Wrong answers caught | Wrong answers missed | Right answers reviewed for nothing |',
    '| ------------ | ---------------- | -------------------- | -------------------- | ---------------------------------- |',
    ...calibration.thresholds.map(
      (row) =>
        `| ${row.threshold.toFixed(1)} | ${ofTotal(row.sentToReview, calibration.points)} | ${row.wrongCaught} | ${row.wrongMissed} | ${row.rightSentToReview} |`,
    ),
  ];
}

/**
 * Per hazard, what the engine found, missed and gave wrongly, then how many issues its
 * answers would lift to the top of the staff list. Hazards that never occur are left out.
 */
export function hazardSection(hazards: HazardScores): string[] {
  if (hazards.compared === 0) return ['No answered real issue carries hazard labels.'];
  const { floor } = hazards;
  return [
    `Over ${hazards.compared} answered real issues whose label lists hazards.`,
    '',
    '| Hazard | Labelled | Found | Missed | Given wrongly |',
    '| ------ | -------- | ----- | ------ | ------------- |',
    ...hazards.perHazard
      .filter((score) => score.labelled > 0 || score.wrong > 0)
      .map(
        (score) =>
          `| ${score.hazard} | ${score.labelled} | ${score.found} | ${score.labelled - score.found} | ${score.wrong} |`,
      ),
    '',
    'An issue that is critical or carries a hazard that can kill arrives at the top of the staff list (the life-safety floor).',
    '',
    `- Lifted by the answers: ${ofTotal(floor.reached, hazards.compared)}`,
    `- Should be lifted, by the labels: ${ofTotal(floor.labelled, hazards.compared)}`,
    `- Lifted rightly: ${floor.rightly}; lifted wrongly: ${floor.wrongly}; not lifted when it should be: ${floor.labelled - floor.rightly}`,
  ];
}

/** Only the wrong cells of the confusion matrix, largest first. */
function confusions(scores: ClassificationScores): string[] {
  const wrong: { expected: string; predicted: string; count: number }[] = [];
  for (const [expected, row] of Object.entries(scores.category.confusion)) {
    for (const [predicted, count] of Object.entries(row)) {
      if (count > 0 && predicted !== expected) wrong.push({ expected, predicted, count });
    }
  }
  if (wrong.length === 0) return ['None.'];
  return wrong
    .sort((a, b) => b.count - a.count)
    .map(
      ({ expected, predicted, count }) =>
        `- ${expected} answered as ${predicted === 'none' ? 'nothing (no usable answer)' : predicted}: ${count}`,
    );
}
