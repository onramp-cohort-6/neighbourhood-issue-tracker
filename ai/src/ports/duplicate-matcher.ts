import type { MatchDuplicateRequest, MatchDuplicateResponse } from '../contract/match-duplicate.js';

/**
 * WHO DECIDES WHETHER A REPORT IS A DUPLICATE
 *
 * The route knows only this interface. Behind it is either the matcher that
 * compares photos with a vision model, or the one that applies the rules alone and
 * therefore never answers "same".
 */
export interface DuplicateMatcher {
  matchDuplicate(request: MatchDuplicateRequest): Promise<MatchDuplicateResponse>;
}
