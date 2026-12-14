import { InjectQueue, Processor } from '@nestjs/bullmq';
import { Inject } from '@nestjs/common';
import { TenantDbProvider, eq, mainSchema, type MainDb } from '@nit/db';
import { QUEUES, indexSyncDeduplication, translationJobId, type JobPayload } from '@nit/shared';
import type { Queue } from 'bullmq';
import { MAIN_DB } from '../infra/infra.module.js';
import { JobProcessor } from '../jobs/job-processor.js';
import { TranslationService } from '../translation/translation.service.js';

const { municipality } = mainSchema;

/**
 * Fills missing languages (see TranslationService). One job per record; the hourly
 * `{ sweep: true }` job finds recent records still missing one, in every municipality,
 * so a translation the model could not do the first time is retried.
 */
@Processor(QUEUES.translation, { concurrency: 2 })
export class TranslationProcessor extends JobProcessor<typeof QUEUES.translation> {
  constructor(
    @Inject(MAIN_DB) private readonly mainDb: MainDb,
    @Inject(TenantDbProvider) private readonly tenants: TenantDbProvider,
    @Inject(TranslationService) private readonly translation: TranslationService,
    @InjectQueue(QUEUES.translation) private readonly queue: Queue,
    @InjectQueue(QUEUES.indexSync) private readonly indexSync: Queue,
  ) {
    super(QUEUES.translation);
  }

  protected async handle(
    payload: JobPayload<typeof QUEUES.translation>,
  ): Promise<{ translated: boolean } | { queued: number }> {
    if ('sweep' in payload) {
      const active = await this.mainDb
        .select({ id: municipality.id })
        .from(municipality)
        .where(eq(municipality.status, 'active'));
      let queued = 0;
      for (const { id: municipalityId } of active) {
        const records = await this.translation.missing(
          await this.tenants.forMunicipality(municipalityId),
        );
        await this.queue.addBulk(
          records.map((record) => ({
            name: 'translate',
            data: { municipalityId, ...record },
            opts: { deduplication: { id: translationJobId(municipalityId, record.id) } },
          })),
        );
        queued += records.length;
      }
      return { queued };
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
