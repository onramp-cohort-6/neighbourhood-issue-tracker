import { Processor } from '@nestjs/bullmq';
import { Inject } from '@nestjs/common';
import { refreshOpenPriorities } from '@nit/db';
import { QUEUES } from '@nit/shared';
import { JobProcessor } from '../jobs/job-processor.js';
import { MunicipalitiesRepository } from '../municipalities/municipalities.repository.js';

/**
 * Hourly: recomputes the priority of every open issue, in every municipality. An issue
 * that only waits changes nothing in the database, yet waiting raises its priority.
 */
@Processor(QUEUES.sla)
export class PriorityProcessor extends JobProcessor<typeof QUEUES.sla> {
  constructor(
    @Inject(MunicipalitiesRepository) private readonly municipalities: MunicipalitiesRepository,
  ) {
    super(QUEUES.sla);
  }

  protected async handle(): Promise<{ changed: number; failedMunicipalities: string[] }> {
    const outcome = await this.municipalities.forEachActive((db) => refreshOpenPriorities(db));
    return {
      changed: outcome.results.reduce((sum, { value }) => sum + value, 0),
      failedMunicipalities: outcome.failed,
    };
  }
}
