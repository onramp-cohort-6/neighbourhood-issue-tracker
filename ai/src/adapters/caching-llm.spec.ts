import { describe, expect, it } from 'vitest';
import { z } from 'zod';
import { FakeLlm } from '../../test/support/fake-llm.js';
import { ProviderError, type StructuredRequest } from '../ports/llm-provider.js';
import { CachingLlm } from './caching-llm.js';

const schema = z.object({ word: z.string() });

function request(change: Partial<StructuredRequest<{ word: string }>> = {}) {
  return {
    task: 'translate',
    promptVersion: 'translate.v1',
    system: 'Translate.',
    userText: 'Large pothole',
    schemaName: 'translation',
    schema,
    maxOutputTokens: 2000,
    deadline: Date.now() + 10_000,
    ...change,
  };
}

function cached(answers: unknown[], options: { ttlMs?: number; maxEntries?: number } = {}) {
  const inner = new FakeLlm(answers);
  const clock = { now: 1_000_000 };
  const reused: string[] = [];
  const llm = new CachingLlm(inner, {
    ttlMs: options.ttlMs ?? 60_000,
    maxEntries: options.maxEntries,
    now: () => clock.now,
    onReuse: (entry) => reused.push(`${entry.task}/${entry.promptVersion}`),
  });
  return { llm, inner, clock, reused };
}

describe('an answer already given', () => {
  it('is reused for the same request, at no cost, without asking the model', async () => {
    const { llm, inner, reused } = cached([{ word: 'first' }, { word: 'second' }]);
    const first = await llm.generate(request());
    const again = await llm.generate(request({ deadline: Date.now() + 99_000 }));

    expect(inner.requests).toHaveLength(1);
    expect(again.value).toEqual({ word: 'first' });
    expect(first.usage.costUsd).toBe(0.001);
    expect(again.usage).toEqual({ inputTokens: 0, outputTokens: 0, costUsd: 0 });
    expect(again.attempts).toBe(0);
    expect(reused).toEqual(['translate/translate.v1']);
  });

  it.each([
    ['the text differs', { userText: 'Small pothole' }],
    ['the instructions differ', { system: 'Translate carefully.' }],
    ['the prompt version differs', { promptVersion: 'translate.v2' }],
    ['a photo is attached', { images: [Buffer.from('photo-a')] }],
  ])('is not reused when %s', async (_case, change) => {
    const { llm, inner } = cached([{ word: 'first' }, { word: 'second' }]);
    await llm.generate(request());
    expect((await llm.generate(request(change))).value).toEqual({ word: 'second' });
    expect(inner.requests).toHaveLength(2);
  });

  it('tells two photos apart by their content', async () => {
    const { llm, inner } = cached([{ word: 'a' }, { word: 'b' }, { word: 'c' }]);
    const withPhoto = (bytes: string) => request({ images: [Buffer.from(bytes)] });
    await llm.generate(withPhoto('photo-a'));
    await llm.generate(withPhoto('photo-b'));
    expect((await llm.generate(withPhoto('photo-a'))).value).toEqual({ word: 'a' });
    expect(inner.requests).toHaveLength(2);
  });

  it('is asked for again once it is too old', async () => {
    const { llm, inner, clock } = cached([{ word: 'first' }, { word: 'second' }], {
      ttlMs: 60_000,
    });
    await llm.generate(request());
    clock.now += 60_001;
    expect((await llm.generate(request())).value).toEqual({ word: 'second' });
    expect(inner.requests).toHaveLength(2);
  });

  it('makes room by dropping the answer used longest ago', async () => {
    const { llm, inner } = cached([{ word: 'a' }, { word: 'b' }, { word: 'c' }, { word: 'a2' }], {
      maxEntries: 2,
    });
    const text = (userText: string) => request({ userText });
    await llm.generate(text('a'));
    await llm.generate(text('b'));
    await llm.generate(text('b')); // b was used last, so a is the one to go
    await llm.generate(text('c'));
    expect((await llm.generate(text('b'))).value).toEqual({ word: 'b' });
    expect((await llm.generate(text('a'))).value).toEqual({ word: 'a2' });
    expect(inner.requests).toHaveLength(4);
  });
});

describe('what is never kept', () => {
  it('asks again after a failure', async () => {
    const { llm, inner } = cached([new ProviderError('unavailable'), { word: 'second' }]);
    await expect(llm.generate(request())).rejects.toMatchObject({ kind: 'unavailable' });
    expect((await llm.generate(request())).value).toEqual({ word: 'second' });
    expect(inner.requests).toHaveLength(2);
  });
});

describe('two identical requests at the same moment', () => {
  it('share one model call', async () => {
    const inner = new FakeLlm([{ word: 'first' }, { word: 'second' }], { delayMs: 30 });
    const llm = new CachingLlm(inner, { ttlMs: 60_000 });
    const [one, two] = await Promise.all([llm.generate(request()), llm.generate(request())]);
    expect(inner.requests).toHaveLength(1);
    expect(one.value).toEqual({ word: 'first' });
    expect(two.value).toEqual({ word: 'first' });
  });

  it('both fail when that call fails, and nothing is kept', async () => {
    const inner = new FakeLlm([new ProviderError('timeout'), { word: 'second' }], { delayMs: 30 });
    const llm = new CachingLlm(inner, { ttlMs: 60_000 });
    const results = await Promise.allSettled([llm.generate(request()), llm.generate(request())]);
    expect(results.map((result) => result.status)).toEqual(['rejected', 'rejected']);
    expect((await llm.generate(request())).value).toEqual({ word: 'second' });
  });
});
