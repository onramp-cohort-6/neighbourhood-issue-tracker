import { Inject, Injectable, Logger } from '@nestjs/common';
import {
  TenantDbProvider,
  areaIdOfPoint,
  areaOutline,
  localizedFrom,
  pendingSyncLagSeconds,
  stillThereRow,
} from '@nit/db';
import {
  DAY_MS,
  MAP_MAX_ITEMS,
  REPORT_DAY_TIME_ZONE,
  STATS_TREND_DAYS,
  NEARBY_MAX_ITEMS,
  toPage,
  toStillThere,
  type IssueStats,
  type IssueStatus,
  type MapIssue,
  type MapQuery,
  type NearbyIssue,
  type NearbyQuery,
  type Page,
  type PlatformOverview,
  type PublicIssue,
  type PublicIssueListQuery,
} from '@nit/shared';
import { AppError } from '../../common/errors/app-error.js';
import { cursorValues } from '../../common/pagination/cursor.js';
import { ENV, type Env } from '../../config/env.js';
import { MediaUrlSigner } from '../../infra/storage/media-url-signer.js';
import { ReportsService } from '../reports/reports.service.js';
import { OverviewRepository, type PublicIssueRow } from './overview.repository.js';

/** What anyone may see of an issue: never the resident's words, photos or device. */
function toMapIssue(row: Omit<PublicIssueRow, 'resolvedAt'>): MapIssue {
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
  } as MapIssue;
}

function withTotal(byStatus: IssueStats['byStatus']): Pick<IssueStats, 'total' | 'byStatus'> {
  const { reported, acknowledged, in_progress, resolved } = byStatus;
  return { total: reported + acknowledged + in_progress + resolved, byStatus };
}

@Injectable()
export class OverviewService {
  private readonly logger = new Logger(OverviewService.name);

  constructor(
    @Inject(OverviewRepository) private readonly repo: OverviewRepository,
    @Inject(ReportsService) private readonly reports: ReportsService,
    @Inject(TenantDbProvider) private readonly tenants: TenantDbProvider,
    @Inject(MediaUrlSigner) private readonly signer: MediaUrlSigner,
    @Inject(ENV) private readonly env: Pick<Env, 'STILL_THERE_AFTER_DAYS'>,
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
    const [timeline, photos, answers, areaId] = await Promise.all([
      this.repo.statusTimeline(db, issueId),
      this.repo.resolutionPhotos(db, issueId),
      stillThereRow(db, issueId),
      areaIdOfPoint(db, row),
    ]);
    // In the index but not yet gone from it: the municipality no longer has the issue.
    if (!answers) throw new AppError('NOT_FOUND', 'Issue not found');
    return {
      ...toMapIssue(row),
      resolvedAt: row.resolvedAt ? row.resolvedAt.toISOString() : null,
      areaId,
      timeline: timeline.map((entry) => ({
        status: entry.status as IssueStatus,
        at: entry.at.toISOString(),
      })),
      resolutionPhotos: photos.map((photo) => ({
        ...this.signer.links(photo.path),
        contentType: photo.contentType,
      })),
      stillThere: toStillThere(answers, this.env.STILL_THERE_AFTER_DAYS),
    };
  }

  async map(query: MapQuery): Promise<{ items: MapIssue[]; truncated: boolean }> {
    const rows = await this.repo.inBox(query, MAP_MAX_ITEMS);
    const truncated = rows.length > MAP_MAX_ITEMS;
    return {
      truncated,
      items: rows.slice(0, MAP_MAX_ITEMS).map(toMapIssue),
    };
  }

  async list(query: PublicIssueListQuery): Promise<Page<MapIssue>> {
    const { sort } = query;
    const cursor = cursorValues(
      query.cursor,
      sort === 'newest' ? ['string'] : ['number', 'string'],
    );
    const rows = await this.repo.list({ ...query, cursor, outline: await this.outlineOf(query) });
    return toPage(rows, query.limit, toMapIssue, (row) => {
      if (sort === 'newest') return [row.id];
      return [sort === 'severity' ? row.severityRank : row.upvoteCount, row.id];
    });
  }

  /**
   * The outline of the area asked for. The areas are in the municipality's database and
   * the list reads the index in the main one, so the outline is fetched and handed over.
   */
  private async outlineOf(query: PublicIssueListQuery): Promise<string | undefined> {
    if (!query.areaId || !query.municipalityId) return undefined;
    const db = await this.tenants.forMunicipality(query.municipalityId);
    const outline = await areaOutline(db, query.areaId);
    if (!outline) throw new AppError('NOT_FOUND', 'No such area in this municipality');
    return outline;
  }

  async stats(municipalityId?: string): Promise<IssueStats> {
    const days = lastDays(STATS_TREND_DAYS);
    // A day early: the first day in Lebanon starts before the same day in UTC.
    const since = new Date(`${days[0]}T00:00:00Z`).getTime() - DAY_MS;
    const [{ upvotes, ...counts }, byCategory, reported, resolved] = await Promise.all([
      this.repo.stats(municipalityId),
      this.repo.categoryCounts(municipalityId),
      this.repo.dailyCounts('reportedAt', new Date(since), municipalityId),
      this.repo.dailyCounts('resolvedAt', new Date(since), municipalityId),
    ]);
    const on = (rows: { date: string; count: number }[], date: string) =>
      rows.find((row) => row.date === date)?.count ?? 0;
    return {
      ...withTotal(counts),
      upvotes,
      byCategory,
      trend: days.map((date) => ({
        date,
        reported: on(reported, date),
        resolved: on(resolved, date),
      })),
    };
  }

  async nearby(query: NearbyQuery): Promise<{ items: NearbyIssue[] }> {
    const rows = await this.repo.nearby(query, NEARBY_MAX_ITEMS);
    return {
      items: rows.map((row) => ({ ...toMapIssue(row), distanceMeters: row.distanceMeters })),
    };
  }

  async overview(): Promise<PlatformOverview> {
    const [rows, unassignedReports, givenUpReports, indexLagSeconds] = await Promise.all([
      this.repo.perMunicipality(),
      this.reports.countUnassigned(),
      this.reports.countGivenUp(),
      this.indexLag(),
    ]);
    return {
      municipalities: rows.map(({ reported, acknowledged, in_progress, resolved, ...row }) => ({
        ...row,
        ...withTotal({ reported, acknowledged, in_progress, resolved }),
        oldestOpenAt: row.oldestOpenAt ? new Date(row.oldestOpenAt).toISOString() : null,
      })),
      unassignedReports,
      givenUpReports,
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

/** The last `count` days in Lebanon as `YYYY-MM-DD`, oldest first, today last. */
export function lastDays(count: number, now = Date.now()): string[] {
  const format = new Intl.DateTimeFormat('en-CA', { timeZone: REPORT_DAY_TIME_ZONE });
  return Array.from({ length: count }, (_, index) =>
    format.format(new Date(now - (count - 1 - index) * DAY_MS)),
  );
}
