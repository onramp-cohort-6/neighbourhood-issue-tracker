import type { LlmProvider, StructuredAnswer, StructuredRequest } from '../ports/llm-provider.js';
import type { DailyBudget } from './daily-budget.js';

/**
 * Gives one kind of work a daily limit of its own, inside the service's overall one.
 *
 * Suggestions are asked for while residents type, by anyone with the app. Without a
 * limit of their own they could spend the whole day's money, and every report after
 * that would go unanalysed until midnight.
 */
export class CappedLlm implements LlmProvider {
  constructor(
    private readonly inner: LlmProvider,
    private readonly budget: DailyBudget,
  ) {}

  async generate<T>(request: StructuredRequest<T>): Promise<StructuredAnswer<T>> {
    this.budget.check();
    const answer = await this.inner.generate(request);
    this.budget.add(answer.usage.costUsd ?? 0);
    return answer;
  }
}
