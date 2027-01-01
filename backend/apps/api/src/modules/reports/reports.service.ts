import { Inject, Injectable } from '@nestjs/common';
import { localizedFrom, newId, type StoredPhoto } from '@nit/db';
import {
  QUEUES,
  toPage,
  type MyReport,
  type Page,
  type PageQuery,
  type ReportReceipt,
  type SubmitReportFields,
  type UnassignedReport,
} from '@nit/shared';
import { deviceKey } from '../../common/auth/device-id.js';
import { cursorValues } from '../../common/pagination/cursor.js';
import type { ValidatedPhoto } from '../../common/upload/photo-files.pipe.js';
import { JobQueue } from '../../infra/queue/job-queue.js';
import { PhotoStorage } from '../../infra/storage/photo-storage.js';
import { ReportLimitService } from '../devices/report-limit.service.js';
import { FollowersService } from '../followers/followers.service.js';
import { GeoService } from '../geo/geo.service.js';
import { ReportsRepository } from './reports.repository.js';

/**
 * REPORT INTAKE: everything a resident waits for, and nothing more.
 *
 *   1. count it against the daily limit (429 when full)
 *   2. find the municipality for the location (PostGIS, one indexed query)
 *   3. save the photos to the bucket
 *   4. store the report (main DB)
 *   5. hand it to the worker
 *
 * Classification, duplicate detection and routing happen in the worker afterwards,
 * so the resident gets an answer in well under a second.
 */
type DeviceReportRow = Awaited<ReturnType<ReportsRepository['listByDevice']>>[number];

/** The title of the issue a report joined; null while it has none. */
function reportTitle(row: DeviceReportRow): MyReport['title'] {
  if (!row.issueId) return null;
  return localizedFrom({ ...row, titleI18n: row.titleI18n ?? {} }, 'title') as MyReport['title'];
}

@Injectable()
export class ReportsService {
  constructor(
    @Inject(ReportsRepository) private readonly reports: ReportsRepository,
    @Inject(ReportLimitService) private readonly limits: ReportLimitService,
    @Inject(GeoService) private readonly geo: GeoService,
    @Inject(PhotoStorage) private readonly storage: PhotoStorage,
    @Inject(JobQueue) private readonly jobs: JobQueue,
    @Inject(FollowersService) private readonly followers: FollowersService,
  ) {}

  async submit(
    deviceId: string,
    fields: SubmitReportFields,
    photos: readonly ValidatedPhoto[],
  ): Promise<ReportReceipt> {
    const now = new Date();
    await this.limits.consume(deviceId, now);
    const location = { lat: fields.lat, lng: fields.lng };
    const reportId = newId('report');
    let municipality: Awaited<ReturnType<GeoService['resolveMunicipality']>>;
    let refCode: string;
    let status: 'received' | 'unassigned';
    const stored: StoredPhoto[] = [];
    try {
      municipality = await this.geo.resolveMunicipality(location);
      stored.push(
        ...(await Promise.all(photos.map((photo) => this.storage.save('reports', photo)))),
      );
      // Outside every municipality: straight to the unassigned pool, nothing to process.
      status = municipality ? 'received' : 'unassigned';
      ({ refCode } = await this.reports.insert({
        id: reportId,
        deviceKey: deviceKey(deviceId),
        municipalityId: municipality?.id ?? null,
        location,
        description: fields.description ?? null,
        category: fields.category ?? null,
        locale: fields.locale,
        photos: stored,
        separate: fields.separate,
        followEmail: await this.followers.addressForReport(fields.followEmail),
        status,
      }));
    } catch (error) {
      // Nothing was saved: no orphan files, and the report does not count against today.
      await this.storage.remove(stored.map((photo) => photo.path));
      await this.limits.release(deviceId, now);
      throw error;
    }

    await this.jobs.requestPhotoProcessing(stored);
    if (municipality) {
      // The job ID makes a duplicate enqueue a no-op. If Redis is down the report is
      // still saved, and the worker's sweep picks it up within minutes.
      await this.jobs.addBestEffort(QUEUES.reportProcessing, { reportId }, { jobId: reportId });
    }
    return { reportId, refCode, status, municipality };
  }

  async mine(deviceId: string, query: PageQuery): Promise<Page<MyReport>> {
    const [afterId] = (cursorValues(query.cursor, ['string']) ?? []) as [string?];
    const rows = await this.reports.listByDevice(deviceKey(deviceId), query.limit, afterId);
    return toPage(
      rows,
      query.limit,
      (row) => ({
        reportId: row.id,
        refCode: row.refCode,
        status: row.status,
        issueStatus: row.issueStatus,
        issueId: row.issueId,
        heldBack: row.heldBack ?? false,
        title: reportTitle(row),
        municipalityId: row.municipalityId,
        submittedAt: row.createdAt.toISOString(),
      }),
      (row) => [row.id],
    );
  }

  /** Reports waiting in the unassigned pool (no municipality covers them). */
  countUnassigned(): Promise<number> {
    return this.reports.countUnassigned();
  }

  /** Reports the worker gave up on: still waiting after their last job. */
  countGivenUp(): Promise<number> {
    return this.reports.countGivenUp();
  }

  /** The unassigned pool for the platform admin: where each report is, newest first. */
  async listUnassigned(query: PageQuery): Promise<Page<UnassignedReport>> {
    const [afterId] = (cursorValues(query.cursor, ['string']) ?? []) as [string?];
    const rows = await this.reports.listUnassigned(query.limit, afterId);
    return toPage(
      rows,
      query.limit,
      (row) => row,
      (row) => [row.reportId],
    );
  }
}
