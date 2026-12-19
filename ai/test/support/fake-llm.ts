import type {
  LlmProvider,
  StructuredAnswer,
  StructuredRequest,
} from '../../src/ports/llm-provider.js';

/**
 * Plays the model: records what it was asked and gives the next scripted answer.
 *
 * An answer that is an Error is thrown, as a provider that failed. `trusting` skips
 * the schema check, for a provider that does not enforce the schema it was given.
 */
export class FakeLlm implements LlmProvider {
  readonly requests: StructuredRequest<unknown>[] = [];

  constructor(
    private readonly answers: unknown[],
    private readonly options: { trusting?: boolean; delayMs?: number } = {},
  ) {}

  async generate<T>(request: StructuredRequest<T>): Promise<StructuredAnswer<T>> {
    this.requests.push(request as StructuredRequest<unknown>);
    if (this.options.delayMs) {
      await new Promise((resolve) => setTimeout(resolve, this.options.delayMs));
    }
    const next = this.answers.shift();
    if (next instanceof Error) throw next;
    return {
      // A real provider only returns what passed the schema.
      value: this.options.trusting ? (next as T) : request.schema.parse(next),
      model: 'fake/model',
      provider: null,
      usage: { inputTokens: 100, outputTokens: 20, costUsd: 0.001 },
      attempts: 1,
    };
  }
}
