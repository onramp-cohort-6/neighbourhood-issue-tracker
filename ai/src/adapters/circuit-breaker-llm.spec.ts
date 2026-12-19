import { describe, expect, it } from 'vitest';
import { z } from 'zod';
import { FakeLlm } from '../../test/support/fake-llm.js';
import { ProviderError } from '../ports/llm-provider.js';
import { CircuitBreakerLlm } from './circuit-breaker-llm.js';

const request = () => ({
  task: 'analyze-report',
  promptVersion: 'v',
  system: 's',
  userText: 'u',
  schemaName: 'n',
  schema: z.object({ ok: z.boolean() }),
  maxOutputTokens: 2000,
  deadline: Date.now() + 10_000,
});

const down = () => new ProviderError('unavailable');
const ok = { ok: true };

function guarded(answers: unknown[]) {
  const inner = new FakeLlm(answers);
  const clock = { now: 1_000_000 };
  const changes: string[] = [];
  const llm = new CircuitBreakerLlm(inner, {
    failuresToOpen: 3,
    cooldownMs: 30_000,
    now: () => clock.now,
    onChange: (state) => changes.push(state),
  });
  /** Calls once and reports how it ended. */
  const call = () =>
    llm.generate(request()).then(
      () => 'answered',
      (error: ProviderError) => `${error.kind}: ${error.message}`,
    );
  return { llm, inner, clock, changes, call };
}

describe('a provider that is down', () => {
  it('is no longer called after enough failures in a row', async () => {
    const { inner, call, changes } = guarded([down(), down(), down(), ok]);
    await call();
    await call();
    expect(changes).toEqual([]);
    await call();
    expect(changes).toEqual(['open']);

    expect(await call()).toMatch(/^unavailable: unavailable: the provider failed repeatedly/);
    expect(inner.requests).toHaveLength(3);
  });

  it('says when it is worth trying again', async () => {
    const { llm, call, clock } = guarded([down(), down(), down()]);
    await call();
    await call();
    await call();
    clock.now += 12_500;
    await expect(llm.generate(request())).rejects.toMatchObject({
      kind: 'unavailable',
      retryAfterSeconds: 18,
    });
  });

  it('counts a timeout as down too', async () => {
    const timeout = () => new ProviderError('timeout');
    const { inner, call } = guarded([timeout(), down(), timeout(), ok]);
    await call();
    await call();
    await call();
    await call();
    expect(inner.requests).toHaveLength(3);
  });
});

describe('after the cooldown', () => {
  it('lets one request through and closes when it is answered', async () => {
    const { inner, call, clock, changes } = guarded([down(), down(), down(), ok, ok]);
    await call();
    await call();
    await call();
    clock.now += 30_000;

    expect(await call()).toBe('answered');
    expect(changes).toEqual(['open', 'closed']);
    expect(await call()).toBe('answered');
    expect(inner.requests).toHaveLength(5);
  });

  it('stays open for another cooldown when that request fails too', async () => {
    const { inner, call, clock, changes } = guarded([down(), down(), down(), down(), ok]);
    await call();
    await call();
    await call();
    clock.now += 30_000;
    await call(); // the test request, which fails
    expect(inner.requests).toHaveLength(4);

    clock.now += 29_000;
    expect(await call()).toMatch(/not calling it for now/);
    expect(inner.requests).toHaveLength(4);
    expect(changes).toEqual(['open']);
  });

  it('lets only one request test the provider at a time', async () => {
    const inner = new FakeLlm([down(), down(), down(), ok, ok], { delayMs: 30 });
    const clock = { now: 0 };
    const llm = new CircuitBreakerLlm(inner, {
      failuresToOpen: 3,
      cooldownMs: 1000,
      now: () => clock.now,
    });
    for (let i = 0; i < 3; i += 1) await llm.generate(request()).catch(() => undefined);
    clock.now += 1000;

    const results = await Promise.allSettled([llm.generate(request()), llm.generate(request())]);
    expect(results.map((result) => result.status)).toEqual(['fulfilled', 'rejected']);
    expect(inner.requests).toHaveLength(4);
  });
});

describe('failures that are not an outage', () => {
  it('starts counting again after an answer', async () => {
    const { inner, call, changes } = guarded([down(), down(), ok, down(), down(), ok]);
    for (let i = 0; i < 6; i += 1) await call();
    expect(inner.requests).toHaveLength(6);
    expect(changes).toEqual([]);
  });

  it.each([
    ['an answer outside the schema', 'bad_output'],
    ['a refusal', 'refused'],
  ] as const)('treats %s as a provider that is up', async (_case, kind) => {
    const { inner, call, changes } = guarded([
      down(),
      down(),
      new ProviderError(kind),
      down(),
      down(),
      ok,
    ]);
    for (let i = 0; i < 6; i += 1) await call();
    expect(inner.requests).toHaveLength(6);
    expect(changes).toEqual([]);
  });

  it.each([
    ['a spent budget', 'budget'],
    ['a wrong key', 'config'],
  ] as const)('neither counts nor forgives %s', async (_case, kind) => {
    const { inner, call, changes } = guarded([down(), down(), new ProviderError(kind), down(), ok]);
    for (let i = 0; i < 5; i += 1) await call();
    // Two failures, something unrelated, a third failure: open, so the fifth is not sent.
    expect(inner.requests).toHaveLength(4);
    expect(changes).toEqual(['open']);
  });
});
