import type { AnalyzeReportResponse } from '@nit/shared';
import { describe, expect, it } from 'vitest';
import type { CivicEngine } from '../../src/ports/civic-engine.js';
import { runClassification, scoreClassification, type Verdict } from './classification.js';
import { casesOf, parseDataset, type ClassificationCase } from './dataset.js';

function labelled(id: string, expected: Verdict, description: string): ClassificationCase {
  return {
    id,
    incident: id,
    split: 'tune',
    image: null,
    description,
    locale: 'en',
    expected,
    source: 'test',
    licence: 'test',
  };
}

function answering(verdict: Verdict): AnalyzeReportResponse {
  return { ...verdict, title: { en: 'A title' }, description: null, confidence: 0.5 };
}

/** An engine that answers by the case's description, so each test scripts its own answers. */
function scripted(answers: Record<string, () => unknown>): CivicEngine {
  return {
    analyzeReport: async (request) =>
      (answers[request.description ?? ''] as () => AnalyzeReportResponse)(),
    matchFieldRole: async () => ({ fieldRoleId: null }),
    translate: async () => ({ translations: {} }),
  };
}

const pothole: Verdict = { valid: true, category: 'pothole', severity: 'high' };
const leak: Verdict = { valid: true, category: 'water_leak', severity: 'critical' };
const selfie: Verdict = { valid: false, category: 'other', severity: 'low' };

/**
 * Seven cases, worked by hand:
 *
 *   1 pothole/high      answered pothole/high        right
 *   2 pothole/high      answered road_damage/low     wrong category, two levels off
 *   3 leak/critical     answered water_leak/high     right category, one level off
 *   4 leak/critical     answered NOT VALID           a real issue rejected
 *   5 selfie (invalid)  answered not valid           caught
 *   6 pothole/high      the engine throws            no answer
 *   7 pothole/high      a category outside the codes no answer (schema)
 */
const cases = [
  labelled('1', pothole, 'one'),
  labelled('2', pothole, 'two'),
  labelled('3', leak, 'three'),
  labelled('4', leak, 'four'),
  labelled('5', selfie, 'five'),
  labelled('6', pothole, 'six'),
  labelled('7', pothole, 'seven'),
];
const engine = scripted({
  one: () => answering(pothole),
  two: () => answering({ valid: true, category: 'road_damage', severity: 'low' }),
  three: () => answering({ valid: true, category: 'water_leak', severity: 'high' }),
  four: () => answering({ valid: false, category: 'other', severity: 'low' }),
  five: () => answering(selfie),
  six: () => {
    throw new Error('provider down');
  },
  seven: () => ({ ...answering(pothole), category: 'crater' }),
});

describe('runClassification and scoreClassification', () => {
  it('counts answers, failures and each quality measure as worked by hand', async () => {
    const results = await runClassification(cases, engine);
    const scores = scoreClassification(results);

    expect(scores).toMatchObject({ cases: 7, answered: 5, errors: 1, schemaFailures: 1 });
    expect(results.map((result) => result.failure)).toEqual([
      null,
      null,
      null,
      null,
      null,
      'error',
      'schema',
    ]);

    // Real issues that were answered: 1, 2, 3, 4. Kept as valid: 1, 2, 3.
    expect(scores.validity).toEqual({
      realIssues: 4,
      keptAsValid: 3,
      recall: 0.75,
      nonIssues: 1,
      caughtAsInvalid: 1,
    });

    // Category, over the six real issues (unanswered ones count as wrong): 1 and 3 are right.
    expect(scores.category.accuracy).toBeCloseTo(2 / 6, 10);
    expect(scores.category.confusion.pothole).toMatchObject({
      pothole: 1,
      road_damage: 1,
      none: 2,
    });
    expect(scores.category.confusion.water_leak).toMatchObject({ water_leak: 1, other: 1 });

    // Severity, over answered real issues 1 to 4: exact 1; within one level 1 and 3.
    expect(scores.severity).toEqual({
      compared: 4,
      exact: 1,
      withinOneLevel: 2,
      criticalExpected: 2,
      criticalCaught: 0,
    });
  });

  it('reports zeros, not NaN, when there is nothing to score', () => {
    const scores = scoreClassification([]);
    expect(scores.validity.recall).toBe(0);
    expect(scores.category.macroF1).toBe(0);
    expect(scores.latencyMs).toEqual({ p50: null, p95: null });
  });
});

describe('parseDataset', () => {
  const line = (change: Partial<ClassificationCase> = {}) =>
    JSON.stringify({ ...labelled('a', pothole, 'text'), ...change });

  it('reads one case per line and gives the file a version', () => {
    const dataset = parseDataset(`${line()}\n\n${line({ id: 'b', incident: 'b' })}\n`, 'x.jsonl');
    expect(dataset.cases.map((item) => item.id)).toEqual(['a', 'b']);
    expect(dataset.sha256).toMatch(/^[0-9a-f]{64}$/);
  });

  it('selects a split', () => {
    const dataset = parseDataset(
      `${line()}\n${line({ id: 'b', incident: 'b', split: 'test' })}`,
      'x.jsonl',
    );
    expect(casesOf(dataset, 'test').map((item) => item.id)).toEqual(['b']);
    expect(casesOf(dataset, 'all')).toHaveLength(2);
  });

  it.each([
    ['a line that is not JSON', `${line()}\n{ broken`, /line 2: not valid JSON/],
    [
      'a category that is not one of the codes',
      line({ expected: { ...pothole, category: 'crater' as 'pothole' } }),
      /line 1/,
    ],
    ['a field it does not know', line({ ...({ note: 'x' } as object) }), /line 1/],
    ['the same id twice', `${line()}\n${line()}`, /"a" appears twice/],
    [
      'one incident in both splits',
      `${line()}\n${line({ id: 'b', split: 'test' })}`,
      /incident "a" is in both splits/,
    ],
  ])('refuses %s', (_case, text, message) => {
    expect(() => parseDataset(text, 'x.jsonl')).toThrow(message);
  });
});
