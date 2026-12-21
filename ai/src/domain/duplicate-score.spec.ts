import type { IssueCategory } from '@nit/shared';
import { describe, expect, it } from 'vitest';
import {
  MAX_DISTANCE_M,
  categoryRelation,
  rankCandidates,
  type ScoredInput,
} from './duplicate-score.js';

const candidate = (issueId: string, changes: Partial<ScoredInput> = {}): ScoredInput => ({
  issueId,
  category: 'pothole',
  distanceMeters: 20,
  ageHours: 24,
  similarity: 0.7,
  ...changes,
});

const ids = (ranking: { ranked: { candidate: ScoredInput }[] }) =>
  ranking.ranked.map((entry) => entry.candidate.issueId);

describe('how two categories relate', () => {
  it('knows the pairs that one physical problem is filed under', () => {
    const related: [IssueCategory, IssueCategory][] = [
      ['pothole', 'road_damage'],
      ['road_damage', 'sidewalk'],
      ['water_leak', 'sewage'],
      ['garbage', 'stray_animals'],
    ];
    for (const [a, b] of related) {
      expect(categoryRelation(a, b)).toBe('related');
      expect(categoryRelation(b, a)).toBe('related');
    }
    expect(categoryRelation('pothole', 'pothole')).toBe('same');
  });

  it('keeps apart what cannot be one problem', () => {
    expect(categoryRelation('pothole', 'streetlight')).toBe('unrelated');
    expect(categoryRelation('pothole', 'water_leak')).toBe('unrelated');
    expect(categoryRelation('graffiti', 'garbage')).toBe('unrelated');
  });

  it('lets "other" rule nothing out: it is what a failed analysis is filed under', () => {
    expect(categoryRelation('other', 'streetlight')).toBe('related');
    expect(categoryRelation('fallen_tree', 'other')).toBe('related');
  });
});

describe('ranking the open issues near a new report', () => {
  it('rules out an issue beyond the search radius, and keeps one exactly on it', () => {
    const ranking = rankCandidates('pothole', [
      candidate('on-the-edge', { distanceMeters: MAX_DISTANCE_M }),
      candidate('beyond', { distanceMeters: MAX_DISTANCE_M + 1 }),
    ]);
    expect(ids(ranking)).toEqual(['on-the-edge']);
    expect(ranking.ruledOut).toEqual([{ issueId: 'beyond', reason: 'too_far' }]);
  });

  it('rules out an issue about something else', () => {
    const ranking = rankCandidates('pothole', [
      candidate('light', { category: 'streetlight' }),
      candidate('road', { category: 'road_damage' }),
    ]);
    expect(ids(ranking)).toEqual(['road']);
    expect(ranking.ruledOut).toEqual([{ issueId: 'light', reason: 'unrelated_category' }]);
  });

  it('rules out by similarity only when a floor is set, and never an issue without a vector', () => {
    const candidates = [
      candidate('unlike', { similarity: 0.3 }),
      candidate('alike', { similarity: 0.5 }),
      candidate('no-vector', { similarity: null }),
    ];
    expect(rankCandidates('pothole', candidates).ruledOut).toEqual([]);

    const withFloor = rankCandidates('pothole', candidates, { similarityFloor: 0.5 });
    expect(withFloor.ruledOut).toEqual([{ issueId: 'unlike', reason: 'not_similar' }]);
    expect(ids(withFloor).sort()).toEqual(['alike', 'no-vector']);
  });

  it('puts the nearer of two otherwise equal issues first', () => {
    const ranking = rankCandidates('pothole', [
      candidate('far', { distanceMeters: 120 }),
      candidate('near', { distanceMeters: 5 }),
    ]);
    expect(ids(ranking)).toEqual(['near', 'far']);
  });

  it('puts the more similar, the same-category and the more recent first', () => {
    expect(
      ids(
        rankCandidates('pothole', [
          candidate('unlike', { similarity: 0.2 }),
          candidate('alike', { similarity: 0.9 }),
        ]),
      ),
    ).toEqual(['alike', 'unlike']);
    expect(
      ids(
        rankCandidates('pothole', [
          candidate('related', { category: 'road_damage' }),
          candidate('same'),
        ]),
      ),
    ).toEqual(['same', 'related']);
    expect(
      ids(
        rankCandidates('pothole', [
          candidate('last-year', { ageHours: 365 * 24 }),
          candidate('yesterday'),
        ]),
      ),
    ).toEqual(['yesterday', 'last-year']);
  });

  it('weighs distance above similarity: the issue at the spot beats the lookalike down the street', () => {
    const ranking = rankCandidates('pothole', [
      candidate('lookalike-down-the-street', { distanceMeters: 140, similarity: 0.9 }),
      candidate('at-the-spot', { distanceMeters: 5, similarity: 0.6 }),
    ]);
    expect(ids(ranking)).toEqual(['at-the-spot', 'lookalike-down-the-street']);
  });

  it('scores between 0 and 1, and 1 only for the same category at the same spot, now, with identical vectors', () => {
    const { ranked } = rankCandidates('pothole', [
      candidate('perfect', { distanceMeters: 0, ageHours: 0, similarity: 1 }),
      candidate('worst', {
        distanceMeters: MAX_DISTANCE_M,
        ageHours: 1_000_000,
        similarity: -1,
        category: 'other',
      }),
    ]);
    expect(ranked[0]?.score).toBeCloseTo(1, 10);
    expect(ranked[1]?.score).toBeGreaterThanOrEqual(0);
    expect(ranked[1]?.score).toBeLessThan(0.15);
  });

  it('shares the weight among the other signals when an issue has no vector', () => {
    // At the same spot, same category, just reported: nothing counts against it, so
    // a missing vector must not cost it anything.
    const { ranked } = rankCandidates('pothole', [
      candidate('no-vector', { distanceMeters: 0, ageHours: 0, similarity: null }),
    ]);
    expect(ranked[0]?.score).toBeCloseTo(1, 10);
  });

  it('answers an empty ranking for no candidates', () => {
    expect(rankCandidates('pothole', [])).toEqual({ ranked: [], ruledOut: [] });
  });
});
