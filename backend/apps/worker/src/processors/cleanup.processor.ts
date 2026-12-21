import { Processor } from '@nestjs/bullmq';
import { Inject } from '@nestjs/common';
import { and, deletePublishedOutbox, isNotNull, lt, mainSchema, or, type MainDb } from '@nit/db';
import { QUEUES, RETENTION_DAYS } from '@nit/shared';
import { MAIN_DB } from '../infra/infra.module.js';
import { JobProcessor } from '../jobs/job-processor.js';
import { OrphanPhotosService } from '../media/orphan-photos.service.js';
import { MunicipalitiesRepository } from '../municipalities/municipalities.repository.js';

const { authSession } = mainSchema;

const daysAgo = (days: number) => new Date(Date.now() - days * 86_400_000);

/** Daily: deletes published outbox rows, dead sign-in sessions and orphaned photos. */
@Processor(QUEUES.cleanup)
export class CleanupProcessor extends JobProcessor<typeof QUEUES.cleanup> {
  constructor(
    @Inject(MAIN_DB) private readonly mainDb: MainDb,
    @Inject(MunicipalitiesRepository) private readonly municipalities: MunicipalitiesRepository,
    @Inject(OrphanPhotosService) private readonly orphanPhotos: OrphanPhotosService,
  ) {
    super(QUEUES.cleanup);
  }

  protected async handle(): Promise<{
    outboxRows: number;
    sessions: number;
    photos: number;
    failedMunicipalities: string[];
  }> {
    const outbox = await this.municipalities.forEachActive((db) =>
      deletePublishedOutbox(db, daysAgo(RETENTION_DAYS.outbox)),
    );
    const outboxRows = outbox.results.reduce((sum, { value }) => sum + value, 0);

    const cutoff = daysAgo(RETENTION_DAYS.sessions);
    const sessions = await this.mainDb
      .delete(authSession)
      .where(
        or(
          lt(authSession.expiresAt, cutoff),
          and(isNotNull(authSession.revokedAt), lt(authSession.revokedAt, cutoff)),
        ),
      );
    const photos = await this.orphanPhotos.sweep();
    return {
      outboxRows,
      sessions: sessions.rowCount ?? 0,
      photos,
      failedMunicipalities: outbox.failed,
    };
  }
}
