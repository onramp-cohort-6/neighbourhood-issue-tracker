import { Logger } from '@nestjs/common';
import { DrizzleQueryError } from '@nit/db';
import { QUEUES } from '@nit/shared';
import type { Job } from 'bullmq';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { JobProcessor } from './job-processor.js';

const WORDS = 'the hole is in front of my house';

class FailingProcessor extends JobProcessor<typeof QUEUES.cleanup> {
  constructor(private readonly error: unknown) {
    super(QUEUES.cleanup);
  }

  protected handle(): Promise<unknown> {
    return Promise.reject(this.error);
  }
}

const job = { id: '7', data: {}, attemptsMade: 0 } as Job;

describe('JobProcessor, when a job fails on a query', () => {
  afterEach(() => vi.restoreAllMocks());

  const failedInsert = () =>
    new DrizzleQueryError(
      'insert into "issue" ("description_en") values ($1)',
      [WORDS],
      Object.assign(new Error('violates check constraint "issue_category_valid"'), {
        code: '23514',
      }),
    );

  it('logs and throws what the database said, never the values of the query', async () => {
    const warn = vi.spyOn(Logger.prototype, 'warn').mockImplementation(() => undefined);

    const thrown = await new FailingProcessor(failedInsert()).process(job).then(
      () => null,
      (error: unknown) => error as Error,
    );

    // BullMQ keeps the message and the stack of what is thrown, for 14 days.
    expect(thrown?.message).toContain('issue_category_valid');
    expect(`${thrown?.message}\n${thrown?.stack}`).not.toContain(WORDS);
    const line = String(warn.mock.calls[0]?.[0]);
    expect(line).toContain('cleanup attempt 1 failed');
    expect(line).toContain('issue_category_valid');
    expect(line).not.toContain(WORDS);
  });

  it('throws any other error as it is', async () => {
    vi.spyOn(Logger.prototype, 'warn').mockImplementation(() => undefined);
    const error = new Error('connect ECONNREFUSED');
    await expect(new FailingProcessor(error).process(job)).rejects.toBe(error);
  });
});
