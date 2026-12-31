import { InjectQueue, Processor } from '@nestjs/bullmq';
import { Inject } from '@nestjs/common';
import { withRequestId } from '@nit/logging';
import { QUEUES, indexSyncDeduplication, translationJobId, type JobPayload } from '@nit/shared';
import type { Job, Queue } from 'bullmq';
import { JobProcessor } from '../jobs/job-processor.js';
import { ReportPipeline, type PipelineOutcome } from '../reports/report-pipeline.js';

/**
 * Turns reports into issues (see ReportPipeline), then asks for the issue index to be
 * updated. The `{ sweep: true }` job, run every two minutes, re-enqueues reports
 * whose job was lost or failed, each time after twice as long.
 *
 * While the job has attempts left, a report the AI could not analyse for a passing
 * reason fails its attempt and is run again after the backoff. The last attempt always
 * ends with an issue.
 */
@Processor(QUEUES.reportProcessing, { concurrency: 4 })
export class ReportProcessingProcessor extends JobProcessor<typeof QUEUES.reportProcessing> {
  constructor(
    @Inject(ReportPipeline) private readonly pipeline: ReportPipeline,
    @InjectQueue(QUEUES.reportProcessing) private readonly reports: Queue,
    @InjectQueue(QUEUES.indexSync) private readonly indexSync: Queue,
    @InjectQueue(QUEUES.translation) private readonly translation: Queue,
  ) {
    super(QUEUES.reportProcessing);
  }

  protected async handle(
    payload: JobPayload<typeof QUEUES.reportProcessing>,
    job: Job,
  ): Promise<PipelineOutcome | { requeued: number }> {
    if ('sweep' in payload) {
      const stuck = await this.pipeline.findStuck();
      // A distinct job ID per job: the earlier ones may still sit in the failed set.
      await this.reports.addBulk(
        stuck.map(({ id, attempts }) => ({
          name: 'process',
          data: { reportId: id },
          opts: { jobId: `${id}-retry-${attempts}` },
        })),
      );
      return { requeued: stuck.length };
    }

    // `attemptsMade` counts the attempts that failed before this one.
    const outcome = await this.pipeline.process(payload.reportId, {
      attempt: job.attemptsMade + 1,
      of: job.opts.attempts ?? 1,
    });
    if (outcome.result === 'created') {
      await this.translation.add(
        'translate',
        withRequestId({
          municipalityId: outcome.municipalityId,
          target: 'issue',
          id: outcome.issueId,
        }),
        { deduplication: { id: translationJobId(outcome.municipalityId, outcome.issueId) } },
      );
    }
    if ('municipalityId' in outcome) {
      await this.indexSync.add('sync', withRequestId({ municipalityId: outcome.municipalityId }), {
        deduplication: indexSyncDeduplication(outcome.municipalityId),
      });
    }
    return outcome;
  }
}
