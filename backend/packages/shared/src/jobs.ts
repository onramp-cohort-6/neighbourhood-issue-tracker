import { z } from 'zod';
import { idSchema } from './ids.js';
import { QUEUES, type QueueName } from './queues.js';

/**
 * JOB PAYLOADS
 *
 * One schema per queue. The API checks a payload before enqueueing and the worker
 * checks it again before processing, so a malformed job fails loudly instead of
 * half-running.
 *
 * Every job must be safe to run twice: BullMQ retries, and the sweeps re-enqueue.
 */
export const JOB_PAYLOADS = {
  [QUEUES.reportProcessing]: z.union([
    z.object({ reportId: idSchema('report') }),
    /** Re-enqueues reports stuck in `received` (e.g. the enqueue after intake failed). */
    z.object({ sweep: z.literal(true) }),
  ]),
  [QUEUES.indexSync]: z.union([
    /** Copies one municipality's pending changes into the issue index. */
    z.object({ municipalityId: z.string().min(1) }),
    /** Does it for every active municipality. Runs on a schedule as a safety net. */
    z.object({ sweep: z.literal(true) }),
  ]),
  [QUEUES.media]: z.object({ mediaId: idSchema('media'), municipalityId: z.string() }),
  [QUEUES.notifications]: z.object({ issueId: idSchema('issue'), municipalityId: z.string() }),
  [QUEUES.sla]: z.object({}),
  [QUEUES.digest]: z.object({ municipalityId: z.string().optional() }),
  [QUEUES.verification]: z.object({}),
  [QUEUES.cleanup]: z.object({}),
} as const satisfies Record<QueueName, z.ZodType>;

export type JobPayload<Q extends QueueName> = z.infer<(typeof JOB_PAYLOADS)[Q]>;

/**
 * Options every job gets. They apply where a job is added, so the API and the worker
 * both register their queues with these.
 */
export const DEFAULT_JOB_OPTIONS = {
  attempts: 3,
  backoff: { type: 'exponential', delay: 5_000 },
  removeOnComplete: { age: 24 * 3600, count: 1_000 },
  // Failed jobs stay for review: this is the dead-letter queue.
  removeOnFail: false,
} as const;

/** A report is given up on (left for a person to look at) after this many attempts. */
export const REPORT_MAX_ATTEMPTS = 5;

/**
 * Deduplication key for "sync this municipality": while one is waiting, more requests
 * for the same municipality are dropped instead of queued.
 */
export function indexSyncDedupId(municipalityId: string): string {
  return `index-sync:${municipalityId}`;
}

/** Recurring jobs: the worker registers these on start (idempotent). */
export const JOB_SCHEDULES = {
  indexSyncSweep: { queue: QUEUES.indexSync, everyMs: 30_000, data: { sweep: true } },
  reportSweep: { queue: QUEUES.reportProcessing, everyMs: 120_000, data: { sweep: true } },
  cleanup: { queue: QUEUES.cleanup, everyMs: 24 * 3600_000, data: {} },
} as const;

/** A report still `received` this long after intake is re-enqueued by the sweep. */
export const REPORT_STUCK_AFTER_SECONDS = 120;

/** Published outbox rows and expired sessions are deleted after this many days. */
export const RETENTION_DAYS = { outbox: 7, sessions: 7 } as const;
