import { describe, expect, it } from 'vitest';
import { z } from 'zod';
import type { LlmProvider, StructuredRequest } from '../ports/llm-provider.js';
import { CappedLlm } from './capped-llm.js';
import { DailyBudget } from './daily-budget.js';

const request: StructuredRequest<string> = {
  task: 'suggest-category',
  promptVersion: 'v1',
  system: 'system',
  userText: 'text',
  schemaName: 'answer',
  schema: z.string(),
  maxOutputTokens: 100,
  deadline: Date.now() + 5000,
};

/** A model whose every answer costs the same. */
function modelAt(costUsd: number | null) {
  const model = {
    calls: 0,
    async generate<T>(asked: StructuredRequest<T>) {
      model.calls += 1;
      return {
        value: asked.schema.parse('ok'),
        model: 'fake/model',
        provider: null,
        usage: { inputTokens: 1, outputTokens: 1, costUsd },
        attempts: 1,
      };
    },
  };
  return model satisfies LlmProvider;
}

describe('CappedLlm', () => {
  it('stops calling the model once its own share of the day is spent', async () => {
    const model = modelAt(0.3);
    const capped = new CappedLlm(model, new DailyBudget(0.5));

    await capped.generate(request);
    await capped.generate(request);
    await expect(capped.generate(request)).rejects.toMatchObject({ kind: 'budget' });
    expect(model.calls).toBe(2);
  });

  it('leaves other work on the same model untouched', async () => {
    const model = modelAt(1);
    const capped = new CappedLlm(model, new DailyBudget(0.5));

    await capped.generate(request);
    await expect(capped.generate(request)).rejects.toMatchObject({ kind: 'budget' });
    await expect(model.generate(request)).resolves.toMatchObject({ value: 'ok' });
  });

  it('counts an answer without a price as free', async () => {
    const capped = new CappedLlm(modelAt(null), new DailyBudget(0.5));
    await capped.generate(request);
    await expect(capped.generate(request)).resolves.toMatchObject({ value: 'ok' });
  });
});
