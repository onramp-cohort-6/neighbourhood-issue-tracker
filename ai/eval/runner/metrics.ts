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

/** One answer: how sure the engine said it was, and whether it was right. */
export interface ConfidencePoint {
  confidence: number;
  correct: boolean;
}

export interface ReliabilityBand {
  /** The band holds confidences from `from` up to, not including, `to`; the last band includes 1. */
  from: number;
  to: number;
  cases: number;
  correct: number;
  /** Share of the band's answers that were right. `null` for an empty band. */
  accuracy: number | null;
  meanConfidence: number | null;
}

/**
 * Is a confidence of 0.9 right nine times in ten? The answers are grouped into bands
 * of stated confidence, and each band shows how often it was actually right. A band
 * whose accuracy is far below its confidence means the engine is too sure of itself there.
 */
export function reliabilityBands(
  points: readonly ConfidencePoint[],
  edges: readonly number[] = [0, 0.5, 0.7, 0.8, 0.9, 1],
): ReliabilityBand[] {
  return edges.slice(0, -1).map((from, index) => {
    const to = edges[index + 1] as number;
    const last = index === edges.length - 2;
    const inBand = points.filter(
      (point) =>
        point.confidence >= from && (last ? point.confidence <= to : point.confidence < to),
    );
    const correct = inBand.filter((point) => point.correct).length;
    return {
      from,
      to,
      cases: inBand.length,
      correct,
      accuracy: inBand.length === 0 ? null : correct / inBand.length,
      meanConfidence:
        inBand.length === 0
          ? null
          : inBand.reduce((sum, point) => sum + point.confidence, 0) / inBand.length,
    };
  });
}

export interface ReviewThreshold {
  threshold: number;
  /** Answers below the threshold: what a person would have to look at. */
  sentToReview: number;
  /** Wrong answers among them: what the review would catch. */
  wrongCaught: number;
  /** Wrong answers at or above the threshold: what would pass unnoticed. */
  wrongMissed: number;
  /** Right answers below the threshold: review work that changes nothing. */
  rightSentToReview: number;
}

/**
 * What would each "review below this confidence" rule cost and catch? One row per
 * candidate threshold, so the trade between staff work and missed errors is visible.
 */
export function reviewThresholds(
  points: readonly ConfidencePoint[],
  thresholds: readonly number[],
): ReviewThreshold[] {
  return thresholds.map((threshold) => {
    const below = points.filter((point) => point.confidence < threshold);
    const wrongCaught = below.filter((point) => !point.correct).length;
    return {
      threshold,
      sentToReview: below.length,
      wrongCaught,
      wrongMissed: points.filter((point) => !point.correct).length - wrongCaught,
      rightSentToReview: below.length - wrongCaught,
    };
  });
}

/** Nearest-rank percentile. `null` when there are no values. */
export function percentile(values: readonly number[], p: number): number | null {
  if (values.length === 0) return null;
  const sorted = [...values].sort((a, b) => a - b);
  const rank = Math.max(1, Math.ceil((p / 100) * sorted.length));
  return sorted[rank - 1] ?? null;
}
