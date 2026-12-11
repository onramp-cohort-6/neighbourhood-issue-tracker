import { WorkerHost } from '@nestjs/bullmq';
import { Logger } from '@nestjs/common';
import { JOB_PAYLOADS, type JobPayload, type QueueName } from '@nit/shared';
import { UnrecoverableError, type Job } from 'bullmq';
import { z } from 'zod';

/**
 * Base class of every processor. It checks the payload against the queue's schema
 * (a malformed job fails at once, without retries), logs the outcome with timing,
 * and hands a typed payload to `handle`.
 *
 * `handle` must be idempotent: BullMQ retries failed jobs, and sweeps re-enqueue.
 */
export abstract class JobProcessor<Q extends QueueName> extends WorkerHost {
  protected readonly logger = new Logger(this.constructor.name);

  protected constructor(private readonly queueName: Q) {
    super();
  }

  protected abstract handle(payload: JobPayload<Q>, job: Job): Promise<unknown>;

  async process(job: Job): Promise<unknown> {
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
        `${this.queueName} ${job.id} done in ${Math.round(performance.now() - started)} ms ${JSON.stringify(result ?? {})}`,
      );
      return result;
    } catch (error) {
      this.logger.warn(
        `${this.queueName} ${job.id} attempt ${job.attemptsMade + 1} failed: ${error instanceof Error ? error.message : String(error)}`,
      );
      throw error;
    }
  }
}
