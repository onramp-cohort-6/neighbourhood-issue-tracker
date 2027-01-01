import { z } from 'zod';
import { DIGEST_TIME_ZONE } from './digest.js';
import { NOTIFIED_STATUSES } from './follow.js';
import { idSchema } from './ids.js';
import { QUEUES, type QueueName } from './queues.js';

/** What the translation job can fill in. */
export const TRANSLATION_TARGETS = ['issue', 'field_role'] as const;
export type TranslationTarget = (typeof TRANSLATION_TARGETS)[number];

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
    /** Asks the AI again about issues it could not analyse at intake, in every municipality. */
    z.object({ reanalyse: z.literal(true) }),
  ]),
  [QUEUES.indexSync]: z.union([
    /** Copies one municipality's pending changes into the issue index. */
    z.object({ municipalityId: z.string().min(1) }),
    /** Does it for every active municipality. Runs on a schedule as a safety net. */
    z.object({ sweep: z.literal(true) }),
  ]),
  [QUEUES.media]: z.union([
    /** Resizes one stored photo and makes its thumbnail. */
    z.object({ path: z.string().min(1) }),
    /** Finds stored photos that have no thumbnail yet. */
    z.object({ sweep: z.literal(true) }),
  ]),
  [QUEUES.notifications]: z.union([
    /** Emails the followers of an issue about one status change; `changeId` is its outbox row. */
    z.object({
      municipalityId: z.string().min(1),
      issueId: idSchema('issue'),
      status: z.enum(NOTIFIED_STATUSES),
      changeId: z.number().int().positive(),
      /** For `duplicate`: the issue that is kept. Its followers gain those of the merged one. */
      mergedInto: idSchema('issue').optional(),
    }),
    /** Asks the followers of old open issues, in every municipality, whether they are still there. */
    z.object({ sweep: z.literal(true) }),
    /** Emails one follower the link that confirms the follow (FOLLOW_CONFIRM_URL is set). */
    z.object({ confirmFollower: idSchema('follower') }),
  ]),
  [QUEUES.sla]: z.object({}),
  /** The weekly digest of one municipality, or of every active one. */
  /**
   * The weekly digest of one municipality, or of every active one. `dueAt` is the moment
   * the digest was due: a job queued again for a week carries it, so that it writes the
   * same week whenever it runs.
   */
  [QUEUES.digest]: z.object({
    municipalityId: z.string().min(1).optional(),
    dueAt: z.iso.datetime().optional(),
  }),
  /** Asks the AI whether the photos of a fix show the problem fixed. */
  [QUEUES.verification]: z.object({
    municipalityId: z.string().min(1),
    issueId: idSchema('issue'),
  }),
  [QUEUES.cleanup]: z.object({}),
  [QUEUES.translation]: z.union([
    /** Fills the missing languages of one issue or field role. */
    z.object({
      municipalityId: z.string().min(1),
      target: z.enum(TRANSLATION_TARGETS),
      id: z.string().min(1),
    }),
    /** Finds recent issues and roles still missing a language, in every municipality. */
    z.object({ sweep: z.literal(true) }),
  ]),
} as const satisfies Record<QueueName, z.ZodType>;

/** One job per change, however often its outbox row is read. A job ID may hold no colon. */
export function statusNoticeJobId(municipalityId: string, changeId: number): string {
  return `notice_${municipalityId}_${changeId}`;
}

/** Same job ID for the same record: a burst of edits is one translation. */
export function translationJobId(municipalityId: string, id: string): string {
  return `translate:${municipalityId}:${id}`;
}

export type JobPayload<Q extends QueueName> = z.infer<(typeof JOB_PAYLOADS)[Q]>;

/**
 * Options every job gets. They apply where a job is added, so the API and the worker
 * both register their queues with these.
 */
export const DEFAULT_JOB_OPTIONS = {
  attempts: 3,
  backoff: { type: 'exponential', delay: 5_000 },
  removeOnComplete: { age: 24 * 3600, count: 1_000 },
  // Failed jobs stay for review (the dead-letter queue), but not forever: while a
  // municipality's database is down, the 30 s sweep fails a job every time.
  removeOnFail: { age: 14 * 24 * 3600, count: 5_000 },
} as const;

/**
 * The job a weekly run queues for a municipality it could not finish (an email not sent,
 * a database away). It starts after five minutes and waits twice as long before each
 * further try (5, 10, 20, 40, 80 minutes), so about two and a half hours of trouble are
 * covered. After that it stays with the failed jobs.
 */
export const DIGEST_RETRY_JOB_OPTIONS = {
  ...DEFAULT_JOB_OPTIONS,
  attempts: 6,
  delay: 5 * 60_000,
  backoff: { type: 'exponential', delay: 5 * 60_000 },
} as const;

/**
 * A job that emails followers (a status change, a confirmation). The default three tries
 * end within 15 seconds, and a mail server is down for minutes: this one waits a minute,
 * then twice as long before each further try (1, 2, 4 ... 64 minutes), so about two hours
 * of trouble are covered. After that it stays with the failed jobs.
 */
export const FOLLOWER_EMAIL_JOB_OPTIONS = {
  ...DEFAULT_JOB_OPTIONS,
  attempts: 8,
  backoff: { type: 'exponential', delay: 60_000 },
} as const;

/**
 * The job that asks the AI for its opinion on a fix. An AI that is busy stays busy for
 * minutes: the same waits as an email to a follower, about two hours in all.
 */
export const AI_OPINION_JOB_OPTIONS = FOLLOWER_EMAIL_JOB_OPTIONS;

/**
 * A report is given up on (left `received`, for a person to look at) after this many
 * jobs. The sweep starts each job after twice as long as the one before (2, 4, 8 ...
 * minutes after the report was sent), so the last one starts about 34 hours after it:
 * an outage of a day does not end a report.
 */
export const REPORT_MAX_ATTEMPTS = 12;

/**
 * "Sync this municipality": requests within half a second of each other become one job
 * (BullMQ's throttle mode: the key that drops the later ones expires on its own).
 *
 * The job starts only after that key has expired. A key that outlived the start of its job
 * dropped the request of a change saved after the job had read the outbox, and that change
 * waited for the 30 s sweep. So: while the key lives the job has not started and will see
 * the change; once the job may start, the next request gets a job of its own.
 */
export const INDEX_SYNC_THROTTLE_MS = 500;
export const INDEX_SYNC_DELAY_MS = INDEX_SYNC_THROTTLE_MS + 250;

export function indexSyncDeduplication(municipalityId: string): { id: string; ttl: number } {
  return { id: `index-sync:${municipalityId}`, ttl: INDEX_SYNC_THROTTLE_MS };
}

/** The options of every "sync this municipality" job, wherever it is added. */
export function indexSyncJobOptions(municipalityId: string) {
  return { deduplication: indexSyncDeduplication(municipalityId), delay: INDEX_SYNC_DELAY_MS };
}

/** At most one job per photo an hour, however often a sweep finds it. */
export function photoDeduplication(path: string): { id: string; ttl: number } {
  return { id: `photo:${path}`, ttl: 3600_000 };
}

/** Recurring jobs: the worker registers these on start (idempotent). */
export const JOB_SCHEDULES = {
  indexSyncSweep: { queue: QUEUES.indexSync, everyMs: 30_000, data: { sweep: true } },
  reportSweep: { queue: QUEUES.reportProcessing, everyMs: 120_000, data: { sweep: true } },
  reanalysisSweep: {
    queue: QUEUES.reportProcessing,
    everyMs: 3600_000,
    data: { reanalyse: true },
  },
  cleanup: { queue: QUEUES.cleanup, everyMs: 24 * 3600_000, data: {} },
  translationSweep: { queue: QUEUES.translation, everyMs: 3600_000, data: { sweep: true } },
  mediaSweep: { queue: QUEUES.media, everyMs: 24 * 3600_000, data: { sweep: true } },
  prioritySweep: { queue: QUEUES.sla, everyMs: 3600_000, data: {} },
  /** Mondays at 08:00 where the municipalities are. */
  weeklyDigest: { queue: QUEUES.digest, cron: '0 8 * * 1', tz: DIGEST_TIME_ZONE, data: {} },
  /** Mondays at 09:00: followers of old open issues are asked whether they are still there. */
  stillThereSweep: {
    queue: QUEUES.notifications,
    cron: '0 9 * * 1',
    tz: DIGEST_TIME_ZONE,
    data: { sweep: true },
  },
} as const;

/**
 * A report still `received` this long after intake is re-enqueued by the sweep, and
 * again each time it is twice as old as the time before.
 */
export const REPORT_STUCK_AFTER_SECONDS = 120;

/**
 * The hourly sweep that asks the AI again about issues it could not analyse at intake:
 * how far back it goes (from when the issue was made, which for a report that waited in the
 * unassigned pool is long after it was sent), how many it takes per municipality in one run, and how many
 * failures of its own an issue gets before it is left to staff for good.
 */
export const REANALYSIS_MAX_AGE_DAYS = 7;
export const REANALYSIS_BATCH = 10;
export const REANALYSIS_MAX_TRIES = 3;

/**
 * Published outbox rows, expired sessions, followers of closed issues and addresses that
 * never confirmed a follow go after this long.
 */
export const RETENTION_DAYS = {
  outbox: 7,
  sessions: 7,
  followers: 30,
  unconfirmedFollowers: 7,
} as const;
