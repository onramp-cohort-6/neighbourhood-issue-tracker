/**
 * Background queues (BullMQ on Redis). The API only enqueues; apps/worker processes.
 * One queue per concern so each can be scaled and throttled on its own.
 */
export const QUEUES = {
  /** Validate, classify, route, dedup, score, save. Trigger: each new report. */
  reportProcessing: 'report-processing',
  /** Resize, strip metadata, thumbnails. Trigger: each upload, daily sweep. */
  media: 'media',
  /** Copy issue changes into the main DB issue index. Trigger: each issue change. */
  indexSync: 'index-sync',
  /** Emails to followers. Trigger: status changes, a follow to confirm, Mondays 09:00 Beirut ("still there?"). */
  notifications: 'notifications',
  /** Refresh priority scores as issues wait (later: find overdue issues and escalate). Trigger: hourly. */
  sla: 'sla',
  /** Weekly summaries per municipality. Trigger: Mondays 08:00 Beirut. */
  digest: 'digest',
  /** The AI's opinion on the photos of a fix. Trigger: each resolved issue. */
  verification: 'verification',
  /** Fill the languages nobody entered. Trigger: new issue, team change, hourly sweep. */
  translation: 'translation',
  /** Old outbox rows, dead sessions, followers nobody will write to again, orphaned photos (later: old IP hashes). Trigger: daily. */
  cleanup: 'cleanup',
} as const;

export type QueueName = (typeof QUEUES)[keyof typeof QUEUES];

/** The queues the worker processes today; the monitoring numbers cover these. */
export const PROCESSED_QUEUES = [
  QUEUES.reportProcessing,
  QUEUES.notifications,
  QUEUES.digest,
  QUEUES.media,
  QUEUES.verification,
  QUEUES.indexSync,
  QUEUES.translation,
  QUEUES.sla,
  QUEUES.cleanup,
] as const;
