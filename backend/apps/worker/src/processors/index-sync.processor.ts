import { InjectQueue, Processor } from '@nestjs/bullmq';
import { Inject } from '@nestjs/common';
import { TenantDbProvider, syncIssueIndex, type MainDb, type SyncResult } from '@nit/db';
import { withRequestId } from '@nit/logging';
import { QUEUES, indexSyncDeduplication, type JobPayload } from '@nit/shared';
import type { Queue } from 'bullmq';
import { MAIN_DB } from '../infra/infra.module.js';
import { JobProcessor } from '../jobs/job-processor.js';
import { MunicipalitiesRepository } from '../municipalities/municipalities.repository.js';

/**
 * Copies issue changes from each municipality's outbox into the main DB's issue index
 * (see `syncIssueIndex` in @nit/db for why this is safe to repeat).
 *
 * - `{ municipalityId }`: enqueued after every issue change, deduplicated per
 *   municipality, so a burst of changes costs one sync.
 * - `{ sweep: true }`: every 30 s, one job per active municipality. The safety net
 *   for a change whose sync request was lost.
 */
@Processor(QUEUES.indexSync, { concurrency: 4 })
export class IndexSyncProcessor extends JobProcessor<typeof QUEUES.indexSync> {
  constructor(
    @Inject(MAIN_DB) private readonly mainDb: MainDb,
    @Inject(TenantDbProvider) private readonly tenants: TenantDbProvider,
    @Inject(MunicipalitiesRepository) private readonly municipalities: MunicipalitiesRepository,
    @InjectQueue(QUEUES.indexSync) private readonly queue: Queue,
  ) {
    super(QUEUES.indexSync);
  }

  protected async handle(
    payload: JobPayload<typeof QUEUES.indexSync>,
  ): Promise<SyncResult | { municipalities: number }> {
    if ('sweep' in payload) {
      const active = await this.municipalities.activeIds();
      await this.queue.addBulk(
        active.map((id) => ({
          name: 'sync',
          data: { municipalityId: id },
          opts: { deduplication: indexSyncDeduplication(id) },
        })),
      );
      return { municipalities: active.length };
    }

    const result = await syncIssueIndex({
      mainDb: this.mainDb,
      tenantDb: await this.tenants.forMunicipality(payload.municipalityId),
      municipalityId: payload.municipalityId,
    });
    if (result.more) {
      // Busy municipality: give other queued work a turn, then continue.
      await this.queue.add('sync', withRequestId(payload), {
        deduplication: indexSyncDeduplication(payload.municipalityId),
      });
    }
    return result;
  }
}
