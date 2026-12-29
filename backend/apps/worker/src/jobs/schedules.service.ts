import { InjectQueue } from '@nestjs/bullmq';
import { Injectable, Logger, type OnApplicationBootstrap } from '@nestjs/common';
import { JOB_SCHEDULES, QUEUES } from '@nit/shared';
import type { Queue } from 'bullmq';

/**
 * Registers the recurring jobs on start. `upsertJobScheduler` is idempotent, so every
 * worker instance can do it and there is still one schedule per job.
 */
@Injectable()
export class SchedulesService implements OnApplicationBootstrap {
  private readonly logger = new Logger(SchedulesService.name);
  private readonly queues: Record<string, Queue>;

  constructor(
    @InjectQueue(QUEUES.indexSync) indexSync: Queue,
    @InjectQueue(QUEUES.reportProcessing) reportProcessing: Queue,
    @InjectQueue(QUEUES.cleanup) cleanup: Queue,
    @InjectQueue(QUEUES.translation) translation: Queue,
    @InjectQueue(QUEUES.sla) sla: Queue,
    @InjectQueue(QUEUES.media) media: Queue,
    @InjectQueue(QUEUES.digest) digest: Queue,
    @InjectQueue(QUEUES.notifications) notifications: Queue,
  ) {
    this.queues = {
      [QUEUES.translation]: translation,
      [QUEUES.indexSync]: indexSync,
      [QUEUES.reportProcessing]: reportProcessing,
      [QUEUES.cleanup]: cleanup,
      [QUEUES.sla]: sla,
      [QUEUES.media]: media,
      [QUEUES.digest]: digest,
      [QUEUES.notifications]: notifications,
    };
  }

  async onApplicationBootstrap(): Promise<void> {
    for (const [name, schedule] of Object.entries(JOB_SCHEDULES)) {
      const queue = this.queues[schedule.queue];
      if (!queue) throw new Error(`No queue registered for schedule ${name}`);
      const when =
        'cron' in schedule
          ? { pattern: schedule.cron, tz: schedule.tz }
          : { every: schedule.everyMs };
      await queue.upsertJobScheduler(name, when, { name, data: schedule.data });
    }
    this.logger.log(`Recurring jobs registered: ${Object.keys(JOB_SCHEDULES).join(', ')}`);
  }
}
