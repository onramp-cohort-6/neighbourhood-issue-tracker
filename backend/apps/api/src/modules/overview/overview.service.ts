import { Inject, Injectable, Logger } from '@nestjs/common';
import { TenantDbProvider, localizedFrom, pendingSyncLagSeconds } from '@nit/db';
import {
  MAP_MAX_ITEMS,
  NEARBY_MAX_ITEMS,
  type IssueStatus,
  type MapIssue,
  type MapQuery,
  type NearbyIssue,
  type NearbyQuery,
  type PlatformOverview,
  type PublicIssue,
} from '@nit/shared';
import { AppError } from '../../common/errors/app-error.js';
import { MediaUrlSigner } from '../../infra/storage/media-url-signer.js';
import { ReportsService } from '../reports/reports.service.js';
import { OverviewRepository } from './overview.repository.js';

@Injectable()
export class OverviewService {
  private readonly logger = new Logger(OverviewService.name);

  constructor(
    @Inject(OverviewRepository) private readonly repo: OverviewRepository,
    @Inject(ReportsService) private readonly reports: ReportsService,
    @Inject(TenantDbProvider) private readonly tenants: TenantDbProvider,
    @Inject(MediaUrlSigner) private readonly signer: MediaUrlSigner,
  ) {}

  /**
   * One public issue: the index row the map shows, then its status timeline and the
   * photos of the fix from its municipality's database. Rejected and duplicate issues
   * answer NOT_FOUND, as on the map.
   */
  async publicIssue(issueId: string): Promise<PublicIssue> {
    const row = await this.repo.findPublic(issueId);
    if (!row) throw new AppError('NOT_FOUND', 'Issue not found');
    const db = await this.tenants.forMunicipality(row.municipalityId);
    const [timeline, photos] = await Promise.all([
      this.repo.statusTimeline(db, issueId),
      this.repo.resolutionPhotos(db, issueId),
    ]);
    return {
      id: row.id,
      municipalityId: row.municipalityId,
      refCode: row.refCode,
      status: row.status,
      category: row.category,
      severity: row.severity,
      title: localizedFrom(row, 'title'),
      location: { lat: row.lat, lng: row.lng },
      upvoteCount: row.upvoteCount,
      reportedAt: row.reportedAt.toISOString(),
      resolvedAt: row.resolvedAt ? row.resolvedAt.toISOString() : null,
      timeline: timeline.map((entry) => ({
        status: entry.status as IssueStatus,
        at: entry.at.toISOString(),
      })),
      resolutionPhotos: photos.map((photo) => ({
        url: this.signer.url(photo.path),
        contentType: photo.contentType,
      })),
    } as PublicIssue;
  }

  async map(query: MapQuery): Promise<{ items: MapIssue[]; truncated: boolean }> {
    const rows = await this.repo.inBox(query, MAP_MAX_ITEMS);
    const truncated = rows.length > MAP_MAX_ITEMS;
    return {
      truncated,
      items: rows.slice(0, MAP_MAX_ITEMS).map((row) => ({
        id: row.id,
        municipalityId: row.municipalityId,
        refCode: row.refCode,
        status: row.status,
        category: row.category,
        severity: row.severity,
        title: localizedFrom(row, 'title'),
        location: { lat: row.lat, lng: row.lng },
        upvoteCount: row.upvoteCount,
        reportedAt: row.reportedAt.toISOString(),
      })) as MapIssue[],
    };
  }

  async nearby(query: NearbyQuery): Promise<{ items: NearbyIssue[] }> {
    const rows = await this.repo.nearby(query, NEARBY_MAX_ITEMS);
    return {
      items: rows.map((row) => ({
        id: row.id,
        municipalityId: row.municipalityId,
        refCode: row.refCode,
        status: row.status,
        category: row.category,
        severity: row.severity,
        title: localizedFrom(row, 'title'),
        location: { lat: row.lat, lng: row.lng },
        upvoteCount: row.upvoteCount,
        reportedAt: row.reportedAt.toISOString(),
        distanceMeters: row.distanceMeters,
      })) as NearbyIssue[],
    };
  }

  async overview(): Promise<PlatformOverview> {
    const [rows, unassignedReports, indexLagSeconds] = await Promise.all([
      this.repo.perMunicipality(),
      this.reports.countUnassigned(),
      this.indexLag(),
    ]);
    return {
      municipalities: rows.map((row) => ({
        ...row,
        oldestOpenAt: row.oldestOpenAt ? new Date(row.oldestOpenAt).toISOString() : null,
      })),
      unassignedReports,
      indexLagSeconds,
    };
  }

  /** Oldest change any municipality has not yet copied to the index. */
  private async indexLag(): Promise<number | null> {
    const ids = await this.repo.activeMunicipalityIds();
    const lags = await Promise.all(
      ids.map(async (id) => {
        try {
          return await pendingSyncLagSeconds(await this.tenants.forMunicipality(id));
        } catch (error) {
          // One unreachable municipality must not take the admin page down.
          this.logger.warn(`Index lag unavailable for ${id}: ${(error as Error).message}`);
          return null;
        }
      }),
    );
    const known = lags.filter((lag): lag is number => lag !== null);
    return known.length > 0 ? Math.max(...known) : null;
  }
}
