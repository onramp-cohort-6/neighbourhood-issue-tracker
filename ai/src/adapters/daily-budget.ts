import { ProviderError } from '../ports/llm-provider.js';

/**
 * A ceiling on what the service may spend on models in one UTC day.
 *
 * Once it is reached the service declines to call the provider, the worker falls
 * back, and reports keep flowing as "needs review". A runaway loop or a flood of
 * reports then costs a known amount instead of an open-ended one.
 *
 * Kept in memory: it restarts from zero when the process restarts, and each
 * instance counts on its own. Good enough for one pilot instance.
 */
export class DailyBudget {
  private day = '';
  private spent = 0;

  constructor(
    private readonly limitUsd: number,
    private readonly now: () => Date = () => new Date(),
  ) {}

  /** Throws when today's limit is already spent. */
  check(): void {
    this.rollOver();
    if (this.spent < this.limitUsd) return;
    const midnight = new Date(this.now());
    midnight.setUTCHours(24, 0, 0, 0);
    const seconds = Math.max(1, Math.ceil((midnight.getTime() - this.now().getTime()) / 1000));
    throw new ProviderError('budget', 'the daily limit is spent', seconds);
  }

  add(costUsd: number): void {
    this.rollOver();
    this.spent += costUsd;
  }

  get spentToday(): number {
    this.rollOver();
    return this.spent;
  }

  private rollOver(): void {
    const today = this.now().toISOString().slice(0, 10);
    if (today === this.day) return;
    this.day = today;
    this.spent = 0;
  }
}
