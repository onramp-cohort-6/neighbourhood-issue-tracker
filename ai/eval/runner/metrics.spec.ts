import { describe, expect, it } from 'vitest';
import {
  accuracy,
  classScores,
  confusionMatrix,
  macroF1,
  percentile,
  type Pair,
} from './metrics.js';

const LABELS = ['a', 'b', 'c'] as const;
type Label = (typeof LABELS)[number];

function repeat(expected: Label, predicted: Label | null, times: number): Pair<Label>[] {
  return Array.from({ length: times }, () => ({ expected, predicted }));
}

/**
 * Worked by hand:
 *
 *            predicted a   b   c
 *   expected a         3   1   0
 *            b         1   2   0
 *            c         0   1   1
 *
 *   a: tp 3, fp 1, fn 1 -> precision 3/4, recall 3/4, F1 0.75
 *   b: tp 2, fp 2, fn 1 -> precision 2/4, recall 2/3, F1 4/7
 *   c: tp 1, fp 0, fn 1 -> precision 1,   recall 1/2, F1 2/3
 *   accuracy 6/9; macro-F1 (3/4 + 4/7 + 2/3) / 3
 */
const pairs: Pair<Label>[] = [
  ...repeat('a', 'a', 3),
  ...repeat('a', 'b', 1),
  ...repeat('b', 'b', 2),
  ...repeat('b', 'a', 1),
  ...repeat('c', 'c', 1),
  ...repeat('c', 'b', 1),
];

describe('accuracy', () => {
  it('is the share of pairs that match', () => {
    expect(accuracy(pairs)).toBeCloseTo(6 / 9, 10);
  });

  it('counts a missing answer as wrong, and is 0 for no pairs', () => {
    expect(accuracy([...repeat('a', 'a', 1), ...repeat('a', null, 1)])).toBe(0.5);
    expect(accuracy([])).toBe(0);
  });
});

describe('confusionMatrix', () => {
  it('counts expected against predicted, with a column for no answer', () => {
    const matrix = confusionMatrix(LABELS, [...pairs, ...repeat('c', null, 2)]);
    expect(matrix.a).toEqual({ a: 3, b: 1, c: 0, none: 0 });
    expect(matrix.b).toEqual({ a: 1, b: 2, c: 0, none: 0 });
    expect(matrix.c).toEqual({ a: 0, b: 1, c: 1, none: 2 });
  });
});

describe('classScores', () => {
  it('gives precision, recall and F1 per class', () => {
    const [a, b, c] = classScores(LABELS, pairs);
    expect(a).toMatchObject({
      label: 'a',
      support: 4,
      predicted: 4,
      precision: 0.75,
      recall: 0.75,
    });
    expect(a?.f1).toBeCloseTo(0.75, 10);
    expect(b).toMatchObject({ label: 'b', support: 3, predicted: 4, precision: 0.5 });
    expect(b?.recall).toBeCloseTo(2 / 3, 10);
    expect(b?.f1).toBeCloseTo(4 / 7, 10);
    expect(c).toMatchObject({ label: 'c', support: 2, predicted: 1, precision: 1, recall: 0.5 });
    expect(c?.f1).toBeCloseTo(2 / 3, 10);
  });

  it('scores a class that was expected but never predicted as 0, not as missing', () => {
    const [a, b] = classScores(LABELS, [...repeat('a', 'a', 2), ...repeat('b', 'a', 2)]);
    expect(a).toMatchObject({ precision: 0.5, recall: 1 });
    expect(b).toMatchObject({ support: 2, predicted: 0, precision: 0, recall: 0, f1: 0 });
  });

  it('lets a missing answer lower recall without touching precision', () => {
    const [a] = classScores(LABELS, [...repeat('a', 'a', 1), ...repeat('a', null, 1)]);
    expect(a).toMatchObject({ support: 2, predicted: 1, precision: 1, recall: 0.5 });
  });
});

describe('macroF1', () => {
  it('is the plain average of the per-class F1', () => {
    expect(macroF1(classScores(LABELS, pairs))).toBeCloseTo((3 / 4 + 4 / 7 + 2 / 3) / 3, 10);
  });

  it('leaves out classes that were neither expected nor predicted', () => {
    // Only a and b take part: F1 of a is 2/3 (p 1/2, r 1), F1 of b is 0.
    const scores = classScores(LABELS, [...repeat('a', 'a', 2), ...repeat('b', 'a', 2)]);
    expect(macroF1(scores)).toBeCloseTo((2 / 3 + 0) / 2, 10);
  });

  it('is 0 when there is nothing to score', () => {
    expect(macroF1(classScores(LABELS, []))).toBe(0);
  });
});

describe('percentile', () => {
  const tenToHundred = [70, 10, 100, 30, 50, 20, 90, 40, 80, 60];

  it('uses the nearest rank on the sorted values', () => {
    expect(percentile(tenToHundred, 50)).toBe(50);
    expect(percentile(tenToHundred, 95)).toBe(100);
    expect(percentile(tenToHundred, 10)).toBe(10);
  });

  it('handles a single value and no values', () => {
    expect(percentile([5], 95)).toBe(5);
    expect(percentile([], 95)).toBeNull();
  });
});
