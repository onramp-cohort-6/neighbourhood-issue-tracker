import { Processor, WorkerHost } from '@nestjs/bullmq';
import { Logger } from '@nestjs/common';
import { QUEUES, type ReportProcessingJob } from '@nit/shared';
import type { Job } from 'bullmq';

/**
 * Skeleton. The pipeline is built here one idempotent step at a time:
 *   validate -> classify -> route (PostGIS) -> dedup -> score -> save issue + outbox
 * A step that already finished is skipped on retry, and a failed or slow AI step marks
 * the report "needs review" and continues: AI never blocks a report from reaching staff.
 */
@Processor(QUEUES.reportProcessing)
export class ReportProcessingProcessor extends WorkerHost {
  private readonly logger = new Logger(ReportProcessingProcessor.name);

  async process(job: Job<ReportProcessingJob>): Promise<void> {
    this.logger.warn(
      `job ${job.id}: report ${job.data.reportId} received, pipeline not implemented yet`,
    );
  }
}
