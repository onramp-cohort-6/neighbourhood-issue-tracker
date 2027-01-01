import { InjectQueue, Processor } from '@nestjs/bullmq';
import { Inject } from '@nestjs/common';
import { withRequestId } from '@nit/logging';
import {
  FOLLOWER_EMAIL_JOB_OPTIONS,
  QUEUES,
  indexSyncJobOptions,
  translationJobId,
  type JobPayload,
} from '@nit/shared';
import type { Job, Queue } from 'bullmq';
import { JobProcessor } from '../jobs/job-processor.js';
import { MunicipalitiesRepository } from '../municipalities/municipalities.repository.js';
import { ReanalysisService } from '../reports/reanalysis.service.js';
import { ReportPipeline, type PipelineOutcome } from '../reports/report-pipeline.js';

/**
 * Turns reports into issues (see ReportPipeline), then asks for the issue index to be
 * updated. The `{ sweep: true }` job, run every two minutes, re-enqueues reports
 * whose job was lost or failed, each time after twice as long. Before that it hands the
 * reports no municipality covered to the one whose outline covers them now.
 *
 * The `{ reanalyse: true }` job, run every hour, asks the AI again about issues it could
 * not analyse at intake (see ReanalysisService).
 *
 * While the job has attempts left, a report the AI could not analyse for a passing
 * reason fails its attempt and is run again after the backoff. The last attempt always
 * ends with an issue.
 */
@Processor(QUEUES.reportProcessing, { concurrency: 4 })
export class ReportProcessingProcessor extends JobProcessor<typeof QUEUES.reportProcessing> {
  constructor(
    @Inject(ReportPipeline) private readonly pipeline: ReportPipeline,
    @Inject(ReanalysisService) private readonly reanalysis: ReanalysisService,
    @Inject(MunicipalitiesRepository) private readonly municipalities: MunicipalitiesRepository,
    @InjectQueue(QUEUES.reportProcessing) private readonly reports: Queue,
    @InjectQueue(QUEUES.indexSync) private readonly indexSync: Queue,
    @InjectQueue(QUEUES.translation) private readonly translation: Queue,
    @InjectQueue(QUEUES.notifications) private readonly notifications: Queue,
  ) {
    super(QUEUES.reportProcessing);
  }

  protected async handle(
    payload: JobPayload<typeof QUEUES.reportProcessing>,
    job: Job,
  ): Promise<
    | PipelineOutcome
    | { requeued: number; adopted: number }
    | { analysed: number; failed: number; failedMunicipalities: string[] }
  > {
    if ('reanalyse' in payload) {
      const sweep = await this.municipalities.forEachActive((db) => this.reanalysis.sweep(db));
      for (const { municipalityId, value } of sweep.results) {
        if (value.analysed === 0) continue;
        await this.indexSync.add(
          'sync',
          withRequestId({ municipalityId }),
          indexSyncJobOptions(municipalityId),
        );
      }
      const total = (key: 'analysed' | 'failed') =>
        sweep.results.reduce((sum, { value }) => sum + value[key], 0);
      return {
        analysed: total('analysed'),
        failed: total('failed'),
        failedMunicipalities: sweep.failed,
      };
    }
    if ('sweep' in payload) {
      // First, so that a report handed over now is run by this same sweep when it is due.
      const adopted = await this.pipeline.adoptUnassigned();
      const stuck = await this.pipeline.findStuck();
      // A job ID per try, so that a job still waiting is not added twice. A finished one is
      // removed at once: BullMQ ignores an ID it still keeps, and a job that failed before
      // its try was counted (main database down) would block the report for two weeks.
      // Why it failed is in report.last_error and in the log.
      await this.reports.addBulk(
        stuck.map(({ id, attempts }) => ({
          name: 'process',
          data: { reportId: id },
          opts: { jobId: `${id}-retry-${attempts}`, removeOnComplete: true, removeOnFail: true },
        })),
      );
      return { requeued: stuck.length, adopted: adopted.length };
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
    if ('confirmFollower' in outcome && outcome.confirmFollower) {
      await this.notifications.add(
        QUEUES.notifications,
        withRequestId({ confirmFollower: outcome.confirmFollower }),
        FOLLOWER_EMAIL_JOB_OPTIONS,
      );
    }
    if ('municipalityId' in outcome) {
      await this.indexSync.add(
        'sync',
        withRequestId({ municipalityId: outcome.municipalityId }),
        indexSyncJobOptions(outcome.municipalityId),
      );
    }
    return outcome;
  }
}
