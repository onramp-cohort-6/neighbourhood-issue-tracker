import { describe, expect, it } from 'vitest';
import { ProviderError } from '../ports/llm-provider.js';
import { DailyBudget } from './daily-budget.js';

function at(iso: string) {
  let now = new Date(iso);
  return { now: () => now, set: (next: string) => (now = new Date(next)) };
}

describe('DailyBudget', () => {
  it('lets calls through until the limit is spent, then says when to come back', () => {
    const clock = at('2026-12-18T22:00:00Z');
    const budget = new DailyBudget(1, clock.now);

    budget.check();
    budget.add(0.6);
    budget.check();
    budget.add(0.6);

    let thrown: unknown;
    try {
      budget.check();
    } catch (error) {
      thrown = error;
    }
    expect(thrown).toBeInstanceOf(ProviderError);
    expect(thrown).toMatchObject({ kind: 'budget', retryAfterSeconds: 2 * 3600 });
    expect(budget.spentToday).toBeCloseTo(1.2, 10);
  });

  it('starts again at midnight UTC', () => {
    const clock = at('2026-12-18T23:59:00Z');
    const budget = new DailyBudget(1, clock.now);
    budget.add(5);
    expect(() => budget.check()).toThrow(ProviderError);

    clock.set('2026-12-19T00:00:01Z');
    expect(() => budget.check()).not.toThrow();
    expect(budget.spentToday).toBe(0);
  });

  it('allows nothing when the limit is zero', () => {
    expect(() => new DailyBudget(0).check()).toThrow(ProviderError);
  });
});
