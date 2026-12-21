import type { IssueCategory } from '@nit/shared';

/**
 * THE DUPLICATE CHECK, STAGE 1: what can be said without a model
 *
 * The backend sends the open issues near a new report. Most of them are plainly
 * other issues: too far, or about something else. Those are ruled out here, by
 * rules a person can read, and the rest are put in order so that the costly
 * comparison of photos (stage 2) looks at the most likely one.
 *
 * Every number below is a starting value to be tuned on real pairs of reports. None
 * was measured on real data: there is none yet.
 */

/** Beyond this, two reports are not treated as one issue. It is the backend's own search radius. */
export const MAX_DISTANCE_M = 150;
/** An issue this old counts as half as likely to be reported again as a fresh one. */
const AGE_FOR_HALF_WEIGHT_HOURS = 90 * 24;

/**
 * Categories that the analysis confuses for one physical problem: broken road
 * surface is a pothole to one photo and road damage to the next.
 */
const RELATED_GROUPS: readonly (readonly IssueCategory[])[] = [
  ['pothole', 'road_damage', 'sidewalk'],
  ['water_leak', 'sewage'],
  ['garbage', 'stray_animals'],
];
/** The category an analysis falls back to. It says nothing, so it rules nothing out. */
const CATCH_ALL: IssueCategory = 'other';

export type CategoryRelation = 'same' | 'related' | 'unrelated';

export function categoryRelation(a: IssueCategory, b: IssueCategory): CategoryRelation {
  if (a === b) return 'same';
  if (a === CATCH_ALL || b === CATCH_ALL) return 'related';
  return RELATED_GROUPS.some((group) => group.includes(a) && group.includes(b))
    ? 'related'
    : 'unrelated';
}

export interface ScoredInput {
  issueId: string;
  category: IssueCategory;
  distanceMeters: number;
  ageHours: number;
  /** Cosine similarity of the two embeddings, or null when there is none. */
  similarity: number | null;
}

export type RuledOutReason = 'too_far' | 'unrelated_category' | 'not_similar';

export interface Ranking<T extends ScoredInput> {
  /** Still possible, most likely first. */
  ranked: { candidate: T; score: number }[];
  ruledOut: { issueId: string; reason: RuledOutReason }[];
}

export interface RankingOptions {
  /**
   * Candidates whose similarity is under this are ruled out. The scale depends on
   * the embedding model, so there is no default: unset, similarity only orders.
   */
  similarityFloor?: number;
}

const WEIGHTS = { proximity: 0.4, similarity: 0.3, category: 0.2, recency: 0.1 } as const;

const clamp = (value: number) => Math.min(1, Math.max(0, value));

/**
 * Rules out the candidates that cannot be the reported issue and orders the rest.
 * The score (0 to 1) only orders: it is not a probability and decides nothing.
 */
export function rankCandidates<T extends ScoredInput>(
  reportCategory: IssueCategory,
  candidates: readonly T[],
  options: RankingOptions = {},
): Ranking<T> {
  const ranking: Ranking<T> = { ranked: [], ruledOut: [] };
  for (const candidate of candidates) {
    const relation = categoryRelation(reportCategory, candidate.category);
    const reason: RuledOutReason | null =
      candidate.distanceMeters > MAX_DISTANCE_M
        ? 'too_far'
        : relation === 'unrelated'
          ? 'unrelated_category'
          : options.similarityFloor !== undefined &&
              candidate.similarity !== null &&
              candidate.similarity < options.similarityFloor
            ? 'not_similar'
            : null;
    if (reason) {
      ranking.ruledOut.push({ issueId: candidate.issueId, reason });
      continue;
    }

    const parts: [weight: number, value: number][] = [
      [WEIGHTS.proximity, 1 - candidate.distanceMeters / MAX_DISTANCE_M],
      [WEIGHTS.category, relation === 'same' ? 1 : 0.5],
      [WEIGHTS.recency, 1 / (1 + candidate.ageHours / AGE_FOR_HALF_WEIGHT_HOURS)],
      // Without a similarity the other three share the whole weight.
      ...(candidate.similarity === null
        ? []
        : [[WEIGHTS.similarity, candidate.similarity] satisfies [number, number]]),
    ];
    const weight = parts.reduce((sum, [share]) => sum + share, 0);
    const score = parts.reduce((sum, [share, value]) => sum + share * clamp(value), 0) / weight;
    ranking.ranked.push({ candidate, score });
  }
  ranking.ranked.sort((a, b) => b.score - a.score);
  return ranking;
}
