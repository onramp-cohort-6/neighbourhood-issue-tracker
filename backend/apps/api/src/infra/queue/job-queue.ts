import { InjectQueue } from '@nestjs/bullmq';
import { Injectable, Logger } from '@nestjs/common';
import { JOB_PAYLOADS, QUEUES, indexSyncDeduplication, type JobPayload } from '@nit/shared';
import type { JobsOptions, Queue } from 'bullmq';

type EnqueuedQueue = typeof QUEUES.reportProcessing | typeof QUEUES.indexSync;

/**
 * Typed, checked enqueueing. A payload that does not match its queue's schema is a
 * bug, so it throws here, at the caller, instead of failing later in the worker.
 */
@Injectable()
export class JobQueue {
  private readonly logger = new Logger(JobQueue.name);
  private readonly queues: Record<EnqueuedQueue, Queue>;

  constructor(
    @InjectQueue(QUEUES.reportProcessing) reportProcessing: Queue,
    @InjectQueue(QUEUES.indexSync) indexSync: Queue,
  ) {
    this.queues = {
      [QUEUES.reportProcessing]: reportProcessing,
      [QUEUES.indexSync]: indexSync,
    };
  }

  async add<Q extends EnqueuedQueue>(
    queue: Q,
    payload: JobPayload<Q>,
    options: JobsOptions = {},
  ): Promise<void> {
    const data = JOB_PAYLOADS[queue].parse(payload);
    await this.queues[queue].add(queue, data, options);
  }

  /** Asks the worker to copy a municipality's issue changes to the index. */
  /** Never throws: the change is already saved, and the 30 s sweep covers a lost request. */
  async requestIndexSync(municipalityId: string): Promise<void> {
    await this.addBestEffort(
      QUEUES.indexSync,
      { municipalityId },
      { deduplication: indexSyncDeduplication(municipalityId) },
    );
  }

  /**
   * Enqueues without failing the caller: for jobs a sweep will redo anyway, so a
   * Redis hiccup must not turn a saved change into an error for the user.
   */
  async addBestEffort<Q extends EnqueuedQueue>(
    queue: Q,
    payload: JobPayload<Q>,
    options: JobsOptions = {},
  ): Promise<void> {
    try {
      await this.add(queue, payload, options);
    } catch (error) {
      this.logger.warn(`Could not enqueue ${queue} (a sweep will retry): ${String(error)}`);
    }
  }
}
