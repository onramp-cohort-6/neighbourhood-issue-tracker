import { readFile } from 'node:fs/promises';
import { describe, expect, it } from 'vitest';
import type { Embedder } from '../../src/ports/embedder.js';
import {
  areaUnderCurve,
  cosine,
  parsePairs,
  runPairs,
  scorePairs,
  thresholdForFullRecall,
  thresholdForPrecision,
  type PairCase,
} from './duplicates.js';
import { HashingEmbedder } from './hashing-embedder.js';

const side = { category: 'pothole', sceneDescription: 'A pothole.', description: null } as const;
const pair: PairCase = { id: 'p1', split: 'tune', same: true, a: side, b: side, source: 'made up' };
const line = (value: object) => JSON.stringify(value);
const scored = (...pairs: [boolean, number][]) =>
  pairs.map(([same, similarity]) => ({ same, similarity }));

describe('parsePairs', () => {
  it('reads one pair per line', () => {
    const dataset = parsePairs(
      `${line(pair)}\n\n${line({ ...pair, id: 'p2', same: false })}\n`,
      'x',
    );
    expect(dataset.cases.map((item) => [item.id, item.same])).toEqual([
      ['p1', true],
      ['p2', false],
    ]);
  });

  it('refuses a malformed pair and gives the line', () => {
    const bad = { ...pair, id: 'p2', a: { ...side, category: 'hole' } };
    expect(() => parsePairs(`${line(pair)}\n${line(bad)}`, 'pairs.jsonl')).toThrow(
      /pairs\.jsonl, line 2/,
    );
  });

  it('refuses the same id twice', () => {
    expect(() => parsePairs(`${line(pair)}\n${line(pair)}`, 'x')).toThrow(/appears twice/);
  });

  it('accepts the dataset in the repository: ten pairs of each kind in each split', async () => {
    const file = new URL('../datasets/duplicate-pairs-v1.jsonl', import.meta.url);
    const { cases } = parsePairs(await readFile(file, 'utf8'), 'duplicate-pairs-v1.jsonl');
    const count = (split: string, same: boolean) =>
      cases.filter((item) => item.split === split && item.same === same).length;
    expect([
      count('tune', true),
      count('tune', false),
      count('test', true),
      count('test', false),
    ]).toEqual([10, 10, 10, 10]);
  });
});

describe('cosine', () => {
  it('is 1 for the same direction, whatever the lengths', () => {
    expect(cosine([1, 2, 3], [2, 4, 6])).toBeCloseTo(1, 12);
  });

  it('is 0 for unrelated vectors and -1 for opposite ones', () => {
    expect(cosine([1, 0], [0, 1])).toBe(0);
    expect(cosine([1, 2], [-1, -2])).toBeCloseTo(-1, 12);
  });

  it('is 0 when a vector is all zeros, instead of dividing by zero', () => {
    expect(cosine([0, 0], [1, 2])).toBe(0);
  });

  it('refuses vectors of different lengths', () => {
    expect(() => cosine([1, 2], [1, 2, 3])).toThrow(/different lengths/);
  });
});

describe('areaUnderCurve', () => {
  it('is 1 when every same pair is above every different pair', () => {
    expect(areaUnderCurve(scored([true, 0.9], [true, 0.8], [false, 0.7], [false, 0.1]))).toBe(1);
  });

  it('is 0 when the order is reversed, and 0.5 when the similarity says nothing', () => {
    expect(areaUnderCurve(scored([true, 0.1], [false, 0.9]))).toBe(0);
    expect(areaUnderCurve(scored([true, 0.5], [false, 0.5]))).toBe(0.5);
  });

  it('counts each crossing: one of four comparisons lost is 0.75', () => {
    expect(areaUnderCurve(scored([true, 0.9], [true, 0.5], [false, 0.6], [false, 0.2]))).toBe(0.75);
  });

  it('is unknown when one kind of pair is missing', () => {
    expect(areaUnderCurve(scored([true, 0.9]))).toBeNull();
  });
});

describe('thresholdForPrecision', () => {
  const pairs = scored([true, 0.95], [true, 0.9], [false, 0.85], [true, 0.8], [false, 0.3]);

  it('stops above the first different pair when no mistake is allowed', () => {
    expect(thresholdForPrecision(pairs, 1)).toEqual({
      threshold: 0.9,
      calledSame: 2,
      precision: 1,
      recall: 2 / 3,
    });
  });

  it('goes lower when some mistakes are allowed', () => {
    // At 0.85 two of three are right, at 0.8 three of four; at 0.3 only three of five.
    expect(thresholdForPrecision(pairs, 0.65)).toMatchObject({ threshold: 0.8, recall: 1 });
  });

  it('does not come back under a similarity where the precision was too low', () => {
    // At 0.85 precision is 2 of 3; at 0.8 it is 3 of 4 again. 0.7 allows the second, not the first.
    expect(thresholdForPrecision(pairs, 0.7)).toMatchObject({ threshold: 0.9 });
  });

  it('finds none when the most similar pair is a different one', () => {
    expect(thresholdForPrecision(scored([false, 0.9], [true, 0.8]), 0.95)).toBeNull();
  });
});

describe('thresholdForFullRecall', () => {
  it('is the similarity of the least similar same pair', () => {
    const pairs = scored([true, 0.95], [false, 0.85], [true, 0.8], [false, 0.3]);
    expect(thresholdForFullRecall(pairs)).toEqual({
      threshold: 0.8,
      calledSame: 3,
      precision: 2 / 3,
      recall: 1,
    });
  });
});

describe('runPairs and scorePairs', () => {
  /** An embedder whose vector says only whether the text mentions a pharmacy. */
  const keyword: Embedder = {
    model: 'test/keyword',
    dimensions: 2,
    embed: async (text) => ({
      model: 'test/keyword',
      vector: text.includes('pharmacy') ? [1, 0] : [0, 1],
    }),
  };
  const pharmacy = { ...side, sceneDescription: 'A pothole beside a pharmacy.' };

  it('embeds each side as the service would, and compares the two vectors', async () => {
    const asked: string[] = [];
    const recording: Embedder = {
      ...keyword,
      embed: async (text, deadline) => {
        asked.push(text);
        return keyword.embed(text, deadline);
      },
    };
    const results = await runPairs(
      [{ ...pair, a: pharmacy, b: { ...pharmacy, description: 'حفرة' } }],
      recording,
    );
    expect(asked).toEqual([
      'A pothole beside a pharmacy.\nCategory: pothole',
      'A pothole beside a pharmacy.\nCategory: pothole\nReported as: حفرة',
    ]);
    expect(results).toEqual([{ id: 'p1', same: true, similarity: 1 }]);
  });

  it('scores the pairs and says whether the two kinds are cleanly apart', async () => {
    const cases: PairCase[] = [
      { ...pair, id: 'same', a: pharmacy, b: pharmacy },
      { ...pair, id: 'different', same: false, a: pharmacy, b: side },
    ];
    const scores = scorePairs(await runPairs(cases, keyword));
    expect(scores).toMatchObject({
      pairs: 2,
      failed: 0,
      same: { pairs: 1, similarity: { lowest: 1, median: 1, highest: 1 } },
      different: { pairs: 1, similarity: { lowest: 0, median: 0, highest: 0 } },
      areaUnderCurve: 1,
      cleanlySeparated: true,
      automatic: { threshold: 1, precision: 1, recall: 1 },
    });
  });

  it('is not cleanly apart when a different pair is as similar as a same pair', async () => {
    const cases: PairCase[] = [
      { ...pair, id: 'same', a: pharmacy, b: pharmacy },
      { ...pair, id: 'different', same: false, a: pharmacy, b: pharmacy },
    ];
    expect(scorePairs(await runPairs(cases, keyword)).cleanlySeparated).toBe(false);
  });

  it('keeps a pair that could not be embedded, counted apart from the scores', async () => {
    const failing: Embedder = {
      ...keyword,
      embed: async () => {
        throw new Error('unavailable');
      },
    };
    const results = await runPairs([pair], failing);
    expect(results).toEqual([{ id: 'p1', same: true, failureDetail: 'unavailable' }]);
    expect(scorePairs(results)).toMatchObject({ pairs: 1, failed: 1, areaUnderCurve: null });
  });
});

describe('HashingEmbedder', () => {
  const embedder = new HashingEmbedder(256);
  const similarity = async (a: string, b: string) =>
    cosine((await embedder.embed(a)).vector, (await embedder.embed(b)).vector);

  it('gives a vector of the length asked for, of length one', async () => {
    const { vector } = await embedder.embed('A pothole beside a pharmacy.');
    expect(vector).toHaveLength(256);
    expect(Math.hypot(...vector)).toBeCloseTo(1, 12);
  });

  it('gives the same vector for the same text, ignoring case and spacing', async () => {
    expect(await similarity('A  Pothole\nhere', 'a pothole here')).toBeCloseTo(1, 12);
  });

  it('puts texts that share words closer than texts that share none', async () => {
    const shared = await similarity('a deep pothole in the road', 'a small pothole in the lane');
    const unrelated = await similarity('a deep pothole in the road', 'حفرة كبيرة قدام الصيدلية');
    expect(shared).toBeGreaterThan(unrelated + 0.2);
  });

  it('answers an empty text with zeros instead of failing', async () => {
    expect((await new HashingEmbedder(8).embed('')).vector).toEqual([0, 0, 0, 0, 0, 0, 0, 0]);
  });
});
