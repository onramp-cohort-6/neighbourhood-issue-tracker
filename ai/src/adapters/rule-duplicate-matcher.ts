import type { MatchDuplicateRequest, MatchDuplicateResponse } from '@nit/shared';
import { rankCandidates, type RankingOptions } from '../domain/duplicate-score.js';
import type { DuplicateMatcher } from '../ports/duplicate-matcher.js';
import { NO_MODEL } from './model-work.js';

/** How sure "different" is when every candidate was ruled out by a rule, not by looking. */
const RULED_OUT_CONFIDENCE = 0.9;

/**
 * The answer when stage 1 leaves no candidate standing: the report is a new issue.
 * With no candidate at all there is nothing it could duplicate.
 */
export function noCandidateLeft(request: MatchDuplicateRequest): MatchDuplicateResponse {
  return {
    verdict: 'different',
    issueId: null,
    confidence: request.candidates.length === 0 ? 1 : RULED_OUT_CONFIDENCE,
  };
}

/**
 * The duplicate check without a model: the rules of stage 1 and nothing else.
 *
 * It can say that a report is a new issue (every candidate is too far or about
 * something else). It can never say "same": that takes a comparison of the photos.
 * What is left is handed to a person as a suggestion, with a confidence of 0
 * because nothing was compared.
 */
export class RuleDuplicateMatcher implements DuplicateMatcher {
  constructor(private readonly options: RankingOptions = {}) {}

  async matchDuplicate(request: MatchDuplicateRequest): Promise<MatchDuplicateResponse> {
    const { ranked } = rankCandidates(request.report.category, request.candidates, this.options);
    const best = ranked[0]?.candidate;
    if (!best) return { ...noCandidateLeft(request), meta: NO_MODEL };
    return { verdict: 'unsure', issueId: best.issueId, confidence: 0, meta: NO_MODEL };
  }
}
