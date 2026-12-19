import { createHash } from 'node:crypto';
import type { LlmProvider, StructuredAnswer, StructuredRequest } from '../ports/llm-provider.js';

export interface CachingOptions {
  /** How long an answer may be reused. */
  ttlMs: number;
  /** The oldest answers are dropped beyond this many. */
  maxEntries?: number;
  now?: () => number;
  /** Called when a request is answered without a model call. Names only, no content. */
  onReuse?: (entry: { task: string; promptVersion: string }) => void;
}

interface Entry {
  expires: number;
  answer: Promise<StructuredAnswer<unknown>>;
}

/**
 * Answers a request it has already seen without asking the model again.
 *
 * The same report reaches the service more than once: the worker retries a job whose
 * later step failed, and a team's name is translated every time it is saved. Two
 * requests are the same when the instructions, the variable text and the photos are
 * the same, byte for byte, so a new prompt version never reuses an old answer.
 *
 * Kept in memory only, for a limited time and a limited number of answers. A request
 * that arrives while an identical one is still being answered waits for that answer
 * instead of paying for a second call. A failure is never kept.
 */
export class CachingLlm implements LlmProvider {
  private readonly entries = new Map<string, Entry>();
  private readonly maxEntries: number;
  private readonly now: () => number;

  constructor(
    private readonly inner: LlmProvider,
    private readonly options: CachingOptions,
  ) {
    this.maxEntries = options.maxEntries ?? 500;
    this.now = options.now ?? Date.now;
  }

  async generate<T>(request: StructuredRequest<T>): Promise<StructuredAnswer<T>> {
    const key = keyOf(request);
    const known = this.entries.get(key);
    if (known && known.expires > this.now()) {
      // Moved to the end: the entries dropped first are the ones used longest ago.
      this.entries.delete(key);
      this.entries.set(key, known);
      const answer = (await known.answer) as StructuredAnswer<T>;
      this.options.onReuse?.({ task: request.task, promptVersion: request.promptVersion });
      // This request cost nothing: the first one already accounted for the call.
      return {
        ...answer,
        usage: { inputTokens: 0, outputTokens: 0, costUsd: 0 },
        attempts: 0,
      };
    }

    const answer = this.inner.generate(request);
    this.entries.delete(key);
    this.entries.set(key, { expires: this.now() + this.options.ttlMs, answer });
    for (const oldest of this.entries.keys()) {
      if (this.entries.size <= this.maxEntries) break;
      this.entries.delete(oldest);
    }
    try {
      return await answer;
    } catch (error) {
      if (this.entries.get(key)?.answer === answer) this.entries.delete(key);
      throw error;
    }
  }
}

/** A hash of everything that decides the answer. The deadline does not. */
function keyOf(request: StructuredRequest<unknown>): string {
  const hash = createHash('sha256').update(
    JSON.stringify([
      request.task,
      request.promptVersion,
      request.schemaName,
      request.system,
      request.userText,
      request.maxOutputTokens,
    ]),
  );
  for (const image of request.images ?? []) {
    hash.update(createHash('sha256').update(image).digest());
  }
  return hash.digest('hex');
}
