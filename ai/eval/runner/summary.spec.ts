import { describe, expect, it } from 'vitest';
import { summarise, type RecordedResult } from './summary.js';

const suggestions = (changes: Record<string, unknown> = {}): RecordedResult['data'] => ({
  suite: 'suggestions',
  date: '2026-12-21',
  split: 'tune',
  includesTestSplit: false,
  target: {
    name: 'openrouter-vendor-model-effort-low-suggest-category.v1',
    model: 'vendor/model',
    promptVersion: 'suggest-category.v1',
  },
  dataset: { file: 'eval/datasets/classification-seed.jsonl', sha256: 'abc' },
  scores: {
    cases: 13,
    right: 12,
    wrong: 1,
    withheld: 0,
    failed: 0,
    latencyMs: { p50: 1836, p95: 3246 },
    fastEnough: 7,
  },
  costUsd: 0.0093,
  ...changes,
});

const vectors = (model: string, costUsd: number): RecordedResult['data'] => ({
  suite: 'duplicates',
  date: '2026-12-21',
  split: 'tune',
  includesTestSplit: false,
  embedder: { name: 'x', model, dimensions: 1024 },
  dataset: { file: 'eval/datasets/duplicate-pairs-v1.jsonl', sha256: 'abc' },
  scores: {
    pairs: 20,
    areaUnderCurve: 0.98,
    same: { pairs: 10, similarity: { lowest: 0.6474, median: 0.77, highest: 0.84 } },
    different: { pairs: 10, similarity: { lowest: 0.47, median: 0.58, highest: 0.6581 } },
  },
  costUsd,
  latencyMs: costUsd > 0 ? { p50: 146, p95: 193 } : null,
});

const rowsOf = (page: string) => page.split('\n').filter((line) => line.startsWith('| 2026'));

describe('the one-page summary of recorded results', () => {
  it('gives each run one row with the numbers its result file holds', () => {
    const page = summarise([{ file: 'a.json', data: suggestions() }]);
    expect(page).toContain('## A category from the text alone (`/suggest-category`)');
    expect(rowsOf(page)).toEqual([
      '| 2026-12-21 | vendor/model, effort low, suggest-category.v1 | tune | 12 of 13 | 1 | 0 | 7 of 13 | 1.8 s / 3.2 s | $0.0093 |',
    ]);
  });

  it('says so while no model was run on held-out data, whatever the rules were run on', () => {
    const rules = suggestions({
      target: { name: 'keywords', model: null, promptVersion: null },
      split: 'test',
      includesTestSplit: true,
      costUsd: 0,
    });
    const page = summarise([
      { file: 'a.json', data: suggestions() },
      { file: 'b.json', data: rules },
      {
        file: 'c.json',
        data: { ...vectors('baseline/hashed-trigrams', 0), includesTestSplit: true },
      },
    ]);
    expect(page).toContain('**No run of a model on a held-out split is recorded here.**');
    // The run itself is still marked, and a run without a model has no time or cost to show.
    expect(page).toContain(
      '| 2026-12-21 | no model (keywords) | **test (held out)** | 12 of 13 | 1 | 0 | n/a | n/a | free |',
    );
  });

  it('counts the held-out runs of a model once there are some', () => {
    const page = summarise([
      { file: 'a.json', data: suggestions({ split: 'test', includesTestSplit: true }) },
      { file: 'b.json', data: { ...vectors('cohere/embed', 0.0002), includesTestSplit: true } },
      { file: 'c.json', data: suggestions() },
    ]);
    expect(page).toContain('2 of the runs with a model are marked **held out**');
    expect(page).not.toContain('No run of a model');
  });

  it('orders the runs of a suite by file name, which starts with the date', () => {
    const page = summarise([
      { file: '2026-12-21-b.json', data: suggestions({ date: '2026-12-21', costUsd: 0.02 }) },
      { file: '2026-12-19-a.json', data: suggestions({ date: '2026-12-19' }) },
    ]);
    expect(rowsOf(page).map((line) => line.slice(2, 12))).toEqual(['2026-12-19', '2026-12-21']);
    expect(page).toContain('$0.020');
  });

  it('shows what separates two vector models: where "same" ends and "different" begins', () => {
    const page = summarise([
      { file: 'a.json', data: vectors('baseline/hashed-trigrams', 0) },
      { file: 'b.json', data: vectors('cohere/embed', 0.000016) },
    ]);
    expect(rowsOf(page)).toEqual([
      '| 2026-12-21 | baseline/hashed-trigrams | tune | 20 | 0.980 | 0.647 | 0.658 | n/a | free |',
      '| 2026-12-21 | cohere/embed | tune | 20 | 0.980 | 0.647 | 0.658 | 0.1 s / 0.2 s | under $0.0001 |',
    ]);
  });

  it('leaves out a suite with no result, and names a suite it does not know', () => {
    const page = summarise([
      { file: 'a.json', data: suggestions() },
      { file: 'b.json', data: { suite: 'something-new', date: '2026-12-22' } },
      { file: 'c.json', data: { notAResult: true } },
    ]);
    expect(page).not.toContain('## Which team handles an issue');
    expect(page).toContain('does not know the suite: something-new.');
  });

  it('writes a page for no results at all', () => {
    expect(summarise([])).toContain('# Everything measured so far');
  });
});
