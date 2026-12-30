import { InjectQueue } from '@nestjs/bullmq';
import { Injectable, Logger } from '@nestjs/common';
import {
  AI_OPINION_JOB_OPTIONS,
  FOLLOWER_EMAIL_JOB_OPTIONS,
  JOB_PAYLOADS,
  QUEUES,
  indexSyncJobOptions,
  photoDeduplication,
  translationJobId,
  type JobPayload,
  type TranslationTarget,
} from '@nit/shared';
import { withRequestId } from '@nit/logging';
import type { JobsOptions, Queue } from 'bullmq';

type EnqueuedQueue =
  | typeof QUEUES.reportProcessing
  | typeof QUEUES.indexSync
  | typeof QUEUES.translation
  | typeof QUEUES.verification
  | typeof QUEUES.media
  | typeof QUEUES.notifications;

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
    @InjectQueue(QUEUES.translation) translation: Queue,
    @InjectQueue(QUEUES.verification) verification: Queue,
    @InjectQueue(QUEUES.media) media: Queue,
    @InjectQueue(QUEUES.notifications) notifications: Queue,
  ) {
    this.queues = {
      [QUEUES.reportProcessing]: reportProcessing,
      [QUEUES.indexSync]: indexSync,
      [QUEUES.translation]: translation,
      [QUEUES.verification]: verification,
      [QUEUES.media]: media,
      [QUEUES.notifications]: notifications,
    };
  }

  async add<Q extends EnqueuedQueue>(
    queue: Q,
    payload: JobPayload<Q>,
    options: JobsOptions = {},
  ): Promise<void> {
    const data = JOB_PAYLOADS[queue].parse(payload);
    await this.queues[queue].add(queue, withRequestId(data), options);
  }

  /** Asks the worker to fill the missing languages of a record. Never throws. */
  async requestTranslation(
    municipalityId: string,
    target: TranslationTarget,
    id: string,
  ): Promise<void> {
    await this.addBestEffort(
      QUEUES.translation,
      { municipalityId, target, id },
      // Throttled, not a fixed job ID: a finished job keeps its ID for a day and would
      // block the translation of a later edit.
      { deduplication: { id: translationJobId(municipalityId, id), ttl: 5_000 }, delay: 2_000 },
    );
  }

  /**
   * Asks the worker for the AI's opinion on the photos of a fix. Never throws: the
   * opinion is a nice-to-have, and the issue is resolved whether or not it arrives.
   */
  async requestResolutionCheck(municipalityId: string, issueId: string): Promise<void> {
    await this.addBestEffort(
      QUEUES.verification,
      { municipalityId, issueId },
      AI_OPINION_JOB_OPTIONS,
    );
  }

  /** Asks the worker to resize saved photos and make their thumbnails. Never throws. */
  async requestPhotoProcessing(photos: readonly { path: string }[]): Promise<void> {
    await Promise.all(
      photos.map(({ path }) =>
        this.addBestEffort(QUEUES.media, { path }, { deduplication: photoDeduplication(path) }),
      ),
    );
  }

  /**
   * Asks the worker to email a follower the link that confirms the follow. Throws when the
   * job cannot be queued: no sweep sends this email later, so the caller must hear of it.
   */
  async requestFollowConfirmation(followerId: string): Promise<void> {
    await this.add(
      QUEUES.notifications,
      { confirmFollower: followerId },
      FOLLOWER_EMAIL_JOB_OPTIONS,
    );
  }

  /** Asks the worker to copy a municipality's issue changes to the index. */
  /** Never throws: the change is already saved, and the 30 s sweep covers a lost request. */
  async requestIndexSync(municipalityId: string): Promise<void> {
    await this.addBestEffort(
      QUEUES.indexSync,
      { municipalityId },
      indexSyncJobOptions(municipalityId),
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
      this.logger.warn(`Could not enqueue ${queue}: ${String(error)}`);
    }
  }
}
