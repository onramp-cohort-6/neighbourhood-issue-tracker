import { InjectQueue, Processor } from '@nestjs/bullmq';
import { Inject } from '@nestjs/common';
import { QUEUES, indexSyncDeduplication, type JobPayload } from '@nit/shared';
import type { Queue } from 'bullmq';
import { JobProcessor } from '../jobs/job-processor.js';
import { ResolutionCheckService } from '../resolution/resolution-check.service.js';

/** One job per resolved issue: the AI's opinion on the photos of the fix. */
@Processor(QUEUES.verification)
export class ResolutionCheckProcessor extends JobProcessor<typeof QUEUES.verification> {
  constructor(
    @Inject(ResolutionCheckService) private readonly checks: ResolutionCheckService,
    @InjectQueue(QUEUES.indexSync) private readonly indexSync: Queue,
  ) {
    super(QUEUES.verification);
  }

  protected async handle(
    payload: JobPayload<typeof QUEUES.verification>,
  ): Promise<{ verdict: string | null }> {
    const verdict = await this.checks.check(payload.municipalityId, payload.issueId);
    if (verdict) {
      await this.indexSync.add(
        'sync',
        { municipalityId: payload.municipalityId },
        { deduplication: indexSyncDeduplication(payload.municipalityId) },
      );
    }
    return { verdict };
  }
}
