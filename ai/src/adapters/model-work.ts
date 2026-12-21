import type { LlmProvider } from '../ports/llm-provider.js';
import type { ConcurrencyLimit } from './concurrency-limit.js';

/** What every model-backed adapter needs to make one call inside the service's limits. */
export interface ModelWork {
  llm: LlmProvider;
  /** One request's whole time budget. */
  deadlineMs: number;
  /** The most a model may write in one answer, its reasoning included. */
  maxOutputTokens: number;
  /** How much model work may run at once; the rest waits its turn. */
  limit: ConcurrencyLimit;
}

/**
 * Work that has not started this long before its deadline is refused instead: the
 * fastest answers measured take two to three seconds, so starting later only spends
 * time and money on a call that will time out.
 */
export const MIN_TIME_TO_ANSWER_MS = 3000;

/**
 * Runs `work` when its turn comes, with the deadline it must meet. The clock starts
 * now, when the request arrives: time spent waiting for a turn counts.
 */
export function inTurn<T>(options: ModelWork, work: (deadline: number) => Promise<T>): Promise<T> {
  const deadline = Date.now() + options.deadlineMs;
  return options.limit.run(deadline - MIN_TIME_TO_ANSWER_MS, () => work(deadline));
}
