import { InjectQueue, Processor } from '@nestjs/bullmq';
import { Inject } from '@nestjs/common';
import { TenantDbProvider } from '@nit/db';
import { QUEUES, indexSyncDeduplication, translationJobId, type JobPayload } from '@nit/shared';
import type { Queue } from 'bullmq';
import { JobProcessor } from '../jobs/job-processor.js';
import { MunicipalitiesRepository } from '../municipalities/municipalities.repository.js';
import { TranslationService } from '../translation/translation.service.js';

/**
 * Fills missing languages (see TranslationService). One job per record; the hourly
 * `{ sweep: true }` job finds recent records still missing one, in every municipality,
 * so a translation the model could not do the first time is retried.
 */
@Processor(QUEUES.translation, { concurrency: 2 })
export class TranslationProcessor extends JobProcessor<typeof QUEUES.translation> {
  constructor(
    @Inject(MunicipalitiesRepository) private readonly municipalities: MunicipalitiesRepository,
    @Inject(TenantDbProvider) private readonly tenants: TenantDbProvider,
    @Inject(TranslationService) private readonly translation: TranslationService,
    @InjectQueue(QUEUES.translation) private readonly queue: Queue,
    @InjectQueue(QUEUES.indexSync) private readonly indexSync: Queue,
  ) {
    super(QUEUES.translation);
  }

  protected async handle(
    payload: JobPayload<typeof QUEUES.translation>,
  ): Promise<{ translated: boolean } | { queued: number; failedMunicipalities: string[] }> {
    if ('sweep' in payload) {
      const sweep = await this.municipalities.forEachActive(async (db, municipalityId) => {
        const records = await this.translation.missing(db);
        await this.queue.addBulk(
          records.map((record) => ({
            name: 'translate',
            data: { municipalityId, ...record },
            opts: { deduplication: { id: translationJobId(municipalityId, record.id) } },
          })),
        );
        return records.length;
      });
      const queued = sweep.results.reduce((sum, { value }) => sum + value, 0);
      return { queued, failedMunicipalities: sweep.failed };
    }

    const db = await this.tenants.forMunicipality(payload.municipalityId, ['active', 'onboarding']);
    const translated =
      payload.target === 'issue'
        ? await this.translation.translateIssue(db, payload.id)
        : await this.translation.translateFieldRole(db, payload.id);
    if (translated && payload.target === 'issue') {
      await this.indexSync.add(
        'sync',
        { municipalityId: payload.municipalityId },
        { deduplication: indexSyncDeduplication(payload.municipalityId) },
      );
    }
    return { translated };
  }
}
