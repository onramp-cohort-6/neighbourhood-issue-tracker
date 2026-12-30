/**
 * The answer itself, without the note on what produced it. That note has its own
 * tests (answer-meta.spec.ts); everywhere else a test states the rest of the answer
 * exactly.
 */
export function answerOf<T extends { meta?: unknown }>(answer: T): Omit<T, 'meta'> {
  const { meta: _meta, ...rest } = answer;
  return rest;
}
