import { WorkerHost } from '@nestjs/bullmq';
import { Logger } from '@nestjs/common';
import { withoutQueryParameters } from '@nit/db';
import { requestIdOf, runWithLogContext } from '@nit/logging';
import { JOB_PAYLOADS, type JobPayload, type QueueName } from '@nit/shared';
import { UnrecoverableError, type Job } from 'bullmq';
import { z } from 'zod';

/**
 * Base class of every processor. It checks the payload against the queue's schema
 * (a malformed job fails at once, without retries), logs the outcome with timing,
 * and hands a typed payload to `handle`. Every log line written meanwhile carries the
 * job's ID and the ID of the request that queued it.
 *
 * A job that fails on a query logs and throws what the database said, never the values
 * of the query: BullMQ keeps the message and the stack of a failed job for 14 days.
 *
 * `handle` must be idempotent: BullMQ retries failed jobs, and sweeps re-enqueue.
 */
export abstract class JobProcessor<Q extends QueueName> extends WorkerHost {
  protected readonly logger = new Logger(this.constructor.name);

  protected constructor(private readonly queueName: Q) {
    super();
  }

  protected abstract handle(payload: JobPayload<Q>, job: Job): Promise<unknown>;

  process(job: Job): Promise<unknown> {
    return runWithLogContext({ requestId: requestIdOf(job.data), jobId: job.id }, () =>
      this.run(job),
    );
  }

  private async run(job: Job): Promise<unknown> {
    const parsed = JOB_PAYLOADS[this.queueName].safeParse(job.data);
    if (!parsed.success) {
      throw new UnrecoverableError(
        `Invalid ${this.queueName} payload: ${z.prettifyError(parsed.error)}`,
      );
    }
    const started = performance.now();
    try {
      const result = await this.handle(parsed.data as JobPayload<Q>, job);
      this.logger.log(
        `${this.queueName} done in ${Math.round(performance.now() - started)} ms ${JSON.stringify(result ?? {})}`,
      );
      return result;
    } catch (thrown) {
      const error = withoutQueryParameters(thrown);
      this.logger.warn(
        `${this.queueName} attempt ${job.attemptsMade + 1} failed: ${error instanceof Error ? error.message : String(error)}`,
      );
      throw error;
    }
  }
}
