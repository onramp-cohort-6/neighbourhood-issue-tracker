/**
 * METRICS
 *
 * Every quality number the project reports comes from these functions, so they are
 * pure and tested against cases worked by hand (metrics.spec.ts).
 */

/** What was labelled, and what the engine said. `null`: it gave no usable answer. */
export interface Pair<Label extends string> {
  expected: Label;
  predicted: Label | null;
}

export interface ClassScore<Label extends string> {
  label: Label;
  /** How many cases were labelled with this class. */
  support: number;
  /** How many times the engine answered this class. */
  predicted: number;
  precision: number;
  recall: number;
  f1: number;
}

export function accuracy<Label extends string>(pairs: readonly Pair<Label>[]): number {
  if (pairs.length === 0) return 0;
  return pairs.filter((pair) => pair.predicted === pair.expected).length / pairs.length;
}

/** Rows are the expected class, columns the predicted one; `none` is no answer. */
export function confusionMatrix<Label extends string>(
  labels: readonly Label[],
  pairs: readonly Pair<Label>[],
): Record<Label, Record<Label | 'none', number>> {
  const emptyRow = () =>
    Object.fromEntries([...labels, 'none'].map((label) => [label, 0])) as Record<
      Label | 'none',
      number
    >;
  const matrix = Object.fromEntries(labels.map((label) => [label, emptyRow()])) as Record<
    Label,
    Record<Label | 'none', number>
  >;
  for (const { expected, predicted } of pairs) matrix[expected][predicted ?? 'none'] += 1;
  return matrix;
}

export function classScores<Label extends string>(
  labels: readonly Label[],
  pairs: readonly Pair<Label>[],
): ClassScore<Label>[] {
  return labels.map((label) => {
    const support = pairs.filter((pair) => pair.expected === label).length;
    const predicted = pairs.filter((pair) => pair.predicted === label).length;
    const hits = pairs.filter((pair) => pair.expected === label && pair.predicted === label).length;
    const precision = predicted === 0 ? 0 : hits / predicted;
    const recall = support === 0 ? 0 : hits / support;
    const f1 = precision + recall === 0 ? 0 : (2 * precision * recall) / (precision + recall);
    return { label, support, predicted, precision, recall, f1 };
  });
}

/**
 * The plain average of the per-class F1, so a rare class weighs as much as a common
 * one. Classes that were neither expected nor predicted take no part: they would
 * pull the average down for a reason that has nothing to do with the engine.
 */
export function macroF1<Label extends string>(scores: readonly ClassScore<Label>[]): number {
  const present = scores.filter((score) => score.support > 0 || score.predicted > 0);
  if (present.length === 0) return 0;
  return present.reduce((sum, score) => sum + score.f1, 0) / present.length;
}

/** Nearest-rank percentile. `null` when there are no values. */
export function percentile(values: readonly number[], p: number): number | null {
  if (values.length === 0) return null;
  const sorted = [...values].sort((a, b) => a - b);
  const rank = Math.max(1, Math.ceil((p / 100) * sorted.length));
  return sorted[rank - 1] ?? null;
}
