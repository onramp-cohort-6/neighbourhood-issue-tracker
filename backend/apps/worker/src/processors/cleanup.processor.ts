import { Processor } from '@nestjs/bullmq';
import { Inject } from '@nestjs/common';
import { and, deletePublishedOutbox, isNotNull, lt, mainSchema, or, type MainDb } from '@nit/db';
import {
  deleteOldReports,
  deletePhotosOfClosedIssues,
  deleteStaleFollowers,
  deleteUnconfirmedFollowers,
} from '@nit/db';
import { QUEUES, RETENTION_DAYS, daysFromNow } from '@nit/shared';
import { ENV, type Env } from '../config/env.js';
import { MAIN_DB } from '../infra/infra.module.js';
import { JobProcessor } from '../jobs/job-processor.js';
import { OrphanPhotosService } from '../media/orphan-photos.service.js';
import { MunicipalitiesRepository } from '../municipalities/municipalities.repository.js';

const { authSession } = mainSchema;

const daysAgo = (days: number) => daysFromNow(-days);

/**
 * Daily: deletes published outbox rows, dead sessions, orphaned photos, the followers of
 * issues closed long ago and the addresses that never confirmed a follow. With
 * REPORT_RETENTION_DAYS and PHOTO_RETENTION_DAYS set, also the reports and the photos of
 * issues closed that many days ago.
 */
@Processor(QUEUES.cleanup)
export class CleanupProcessor extends JobProcessor<typeof QUEUES.cleanup> {
  constructor(
    @Inject(MAIN_DB) private readonly mainDb: MainDb,
    @Inject(MunicipalitiesRepository) private readonly municipalities: MunicipalitiesRepository,
    @Inject(OrphanPhotosService) private readonly orphanPhotos: OrphanPhotosService,
    @Inject(ENV)
    private readonly env: Pick<Env, 'REPORT_RETENTION_DAYS' | 'PHOTO_RETENTION_DAYS'>,
  ) {
    super(QUEUES.cleanup);
  }

  protected async handle(): Promise<{
    outboxRows: number;
    sessions: number;
    photos: number;
    followers: number;
    unconfirmedFollowers: number;
    reports: number;
    issuePhotos: number;
    failedMunicipalities: string[];
  }> {
    // Addresses first: a later step that fails must not keep them past their days.
    const followers = await deleteStaleFollowers(this.mainDb, daysAgo(RETENTION_DAYS.followers));
    const unconfirmedFollowers = await deleteUnconfirmedFollowers(
      this.mainDb,
      daysAgo(RETENTION_DAYS.unconfirmedFollowers),
    );
    const { REPORT_RETENTION_DAYS: reportDays, PHOTO_RETENTION_DAYS: photoDays } = this.env;
    const reports = reportDays > 0 ? await deleteOldReports(this.mainDb, daysAgo(reportDays)) : 0;
    const cutoff = daysAgo(RETENTION_DAYS.sessions);
    const sessions = await this.mainDb
      .delete(authSession)
      .where(
        or(
          lt(authSession.expiresAt, cutoff),
          and(isNotNull(authSession.revokedAt), lt(authSession.revokedAt, cutoff)),
        ),
      );
    const outbox = await this.municipalities.forEachActive((db) =>
      deletePublishedOutbox(db, daysAgo(RETENTION_DAYS.outbox)),
    );
    const outboxRows = outbox.results.reduce((sum, { value }) => sum + value, 0);
    const media =
      photoDays > 0
        ? await this.municipalities.forEachActive((db) =>
            deletePhotosOfClosedIssues(db, daysAgo(photoDays)),
          )
        : { results: [], failed: [] };
    const issuePhotos = media.results.reduce((sum, { value }) => sum + value, 0);
    // Last: the files of what was deleted above go too, and it reads every municipality's
    // database and fails when one is away.
    const photos = await this.orphanPhotos.sweep();
    return {
      outboxRows,
      sessions: sessions.rowCount ?? 0,
      photos,
      followers,
      unconfirmedFollowers,
      reports,
      issuePhotos,
      failedMunicipalities: [...new Set([...outbox.failed, ...media.failed])],
    };
  }
}
