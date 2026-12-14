import { Inject, Injectable, Logger } from '@nestjs/common';
import { TenantDbProvider, pendingSyncLagSeconds, toLocalizedText } from '@nit/db';
import { MAP_MAX_ITEMS, type MapIssue, type MapQuery, type PlatformOverview } from '@nit/shared';
import { ReportsService } from '../reports/reports.service.js';
import { OverviewRepository } from './overview.repository.js';

@Injectable()
export class OverviewService {
  private readonly logger = new Logger(OverviewService.name);

  constructor(
    @Inject(OverviewRepository) private readonly repo: OverviewRepository,
    @Inject(ReportsService) private readonly reports: ReportsService,
    @Inject(TenantDbProvider) private readonly tenants: TenantDbProvider,
  ) {}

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
        title: toLocalizedText({
          en: row.titleEn,
          ar: row.titleAr,
          fr: row.titleFr,
          i18n: row.titleI18n,
        }),
        location: { lat: row.lat, lng: row.lng },
        upvoteCount: row.upvoteCount,
        reportedAt: row.reportedAt.toISOString(),
      })) as MapIssue[],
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
