import { describe, expect, it } from 'vitest';
import { KeywordCategorySuggester } from '../../src/adapters/category-suggesters.js';
import type { CategorySuggester } from '../../src/ports/category-suggester.js';
import type { ClassificationCase } from './dataset.js';
import {
  expectedSuggestion,
  runSuggestions,
  scoreSuggestions,
  suggestionsMarkdown,
  type SuggestionRow,
} from './suggestions.js';

const textCase = (
  id: string,
  description: string | null,
  category: ClassificationCase['expected']['category'],
  valid = true,
): ClassificationCase => ({
  id,
  incident: id,
  split: 'tune',
  image: null,
  description,
  locale: 'en',
  expected: { valid, category, severity: 'medium' },
  source: 'written for this test',
  licence: 'project',
});

const row = (changes: Partial<SuggestionRow>): SuggestionRow => ({
  id: 'case',
  locale: 'en',
  expected: 'pothole',
  suggested: 'pothole',
  confidence: 0.9,
  latencyMs: 800,
  ...changes,
});

describe('what a form should preselect for a case', () => {
  it('is the category of a real issue, and nothing for what is not one', () => {
    expect(expectedSuggestion(textCase('a', 'a hole', 'pothole'))).toBe('pothole');
    expect(expectedSuggestion(textCase('b', 'buy my phone', 'other', false))).toBeNull();
  });
});

describe('running the suggestions suite', () => {
  it('asks for each case that has a text, and keeps a failure as a row', async () => {
    const failing: CategorySuggester = {
      async suggestCategory({ description }) {
        if (description.includes('boom')) throw new Error('the model is down');
        return new KeywordCategorySuggester().suggestCategory({ description, locale: 'en' });
      },
    };
    const rows = await runSuggestions(
      [
        textCase('found', 'a deep hole in the street', 'pothole'),
        textCase('photo-only', null, 'garbage'),
        textCase('nothing', 'hello there', 'other', false),
        textCase('failed', 'boom', 'graffiti'),
      ],
      failing,
    );

    expect(rows.map((item) => item.id)).toEqual(['found', 'nothing', 'failed']);
    expect(rows[0]).toMatchObject({ expected: 'pothole', suggested: 'pothole', confidence: 0.5 });
    expect(rows[1]).toMatchObject({ expected: null, suggested: null });
    expect(rows[2]).toMatchObject({ expected: 'graffiti', error: 'the model is down' });
    expect(rows[2]?.suggested).toBeUndefined();
  });
});

describe('scoring suggestions', () => {
  const rows = [
    row({ id: 'right' }),
    row({ id: 'right-none', expected: null, suggested: null }),
    row({ id: 'wrong', suggested: 'road_damage', latencyMs: 2500 }),
    row({ id: 'wrong-where-none', expected: null, suggested: 'garbage' }),
    row({ id: 'withheld', suggested: null, latencyMs: 2000 }),
    row({ id: 'failed', suggested: undefined, confidence: undefined, latencyMs: 5000 }),
  ];

  it('tells a wrong suggestion from a withheld one and from no answer', () => {
    expect(scoreSuggestions(rows)).toMatchObject({
      cases: 6,
      right: 2,
      wrong: 2,
      withheld: 1,
      failed: 1,
    });
  });

  it('counts what was there in time for a form, the limit included', () => {
    const scores = scoreSuggestions(rows);
    expect(scores.fastEnough).toBe(4);
    expect(scores.latencyMs).toEqual({ p50: 800, p95: 5000 });
  });

  it('scores nothing for no cases', () => {
    expect(scoreSuggestions([])).toMatchObject({
      cases: 0,
      right: 0,
      latencyMs: { p50: null, p95: null },
    });
  });
});

describe('the report of a suggestions run', () => {
  const result = (model: string | null) => ({
    suite: 'suggestions' as const,
    date: '2026-12-21',
    split: 'tune',
    includesTestSplit: false,
    target: { name: model ? 'openrouter-x' : 'keywords', model, promptVersion: model && 'p.v1' },
    dataset: { file: 'set.jsonl', sha256: 'abc' },
    scores: scoreSuggestions([row({}), row({ id: 'off', suggested: 'garbage' })]),
    costUsd: 0.0012,
    cases: [
      row({}),
      row({ id: 'off', suggested: 'garbage' }),
      row({ id: 'out', suggested: undefined }),
    ],
  });

  it('marks every suggestion that differs and says what the counts are worth', () => {
    const text = suggestionsMarkdown(result('vendor/model'));
    expect(text).toContain(
      '| Right (the expected category, or none where none was expected) | 1 of 2 |',
    );
    expect(text).toContain('| off | en | pothole | garbage **differs** | 0.9 | 800 |');
    expect(text).toContain('| out | en | pothole | no answer |');
    expect(text).toContain('Answered within 2000 ms');
    expect(text).toContain('Cost of the run: $0.0012');
    expect(text).toContain('not how often it would be right for real residents');
  });

  it('leaves time and cost out for the keyword rules, which take none', () => {
    const text = suggestionsMarkdown(result(null));
    expect(text).not.toContain('Answered within');
    expect(text).not.toContain('Cost of the run');
  });
});
