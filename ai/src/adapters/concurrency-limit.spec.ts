import { describe, expect, it } from 'vitest';
import { BusyError, ConcurrencyLimit } from './concurrency-limit.js';

const FAR = () => Date.now() + 10_000;

/** A piece of work that finishes when told to. */
function job() {
  let finish!: (value: string) => void;
  const done = new Promise<string>((resolve) => (finish = resolve));
  return { work: () => done, finish };
}

/** Lets everything that can run now, run. */
const settle = () => new Promise((resolve) => setImmediate(resolve));

describe('ConcurrencyLimit', () => {
  it('runs up to the limit at once and the rest in the order they came', async () => {
    const limit = new ConcurrencyLimit(2);
    const started: number[] = [];
    const jobs = [job(), job(), job(), job()];
    const runs = jobs.map((item, index) =>
      limit.run(FAR(), () => {
        started.push(index);
        return item.work();
      }),
    );

    await settle();
    expect(started).toEqual([0, 1]);

    jobs[1]?.finish('b');
    await settle();
    expect(started).toEqual([0, 1, 2]);

    jobs[0]?.finish('a');
    jobs[2]?.finish('c');
    jobs[3]?.finish('d');
    expect(await Promise.all(runs)).toEqual(['a', 'b', 'c', 'd']);
    expect(started).toEqual([0, 1, 2, 3]);
  });

  it('frees the slot when the work fails', async () => {
    const limit = new ConcurrencyLimit(1);
    await expect(limit.run(FAR(), () => Promise.reject(new Error('boom')))).rejects.toThrow('boom');
    expect(await limit.run(FAR(), async () => 'next')).toBe('next');
  });

  it('refuses work still waiting at its latest start, and never starts it', async () => {
    const limit = new ConcurrencyLimit(1);
    const first = job();
    const running = limit.run(FAR(), first.work);
    let started = false;

    await expect(
      limit.run(Date.now() + 20, async () => {
        started = true;
      }),
    ).rejects.toBeInstanceOf(BusyError);
    expect(started).toBe(false);

    // The refused request left the queue: the slot goes to the next real one.
    first.finish('a');
    await running;
    expect(await limit.run(FAR(), async () => 'after')).toBe('after');
  });
});
