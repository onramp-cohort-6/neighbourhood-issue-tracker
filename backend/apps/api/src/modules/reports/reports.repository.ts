import { Inject, Injectable } from '@nestjs/common';
import {
  and,
  countReportsGivenUp,
  desc,
  eq,
  geoPoint,
  listUnassignedReports,
  lt,
  mainSchema,
  newRefCode,
  sql,
  type MainDb,
  type StoredPhoto,
} from '@nit/db';
import type { IssueCategory, ReportStatus, UnassignedReport } from '@nit/shared';
import { MAIN_DB } from '../../infra/database/database.module.js';

const { report, issueIndex } = mainSchema;

const UNIQUE_VIOLATION = '23505';
const REF_CODE_ATTEMPTS = 5;

export interface NewReport {
  id: string;
  deviceKey: string;
  municipalityId: string | null;
  location: { lat: number; lng: number };
  description: string | null;
  category: IssueCategory | null;
  locale: string;
  photos: StoredPhoto[];
  separate: boolean;
  followEmail: string | null;
  status: ReportStatus;
}

/** Resident reports, in the main database. */
@Injectable()
export class ReportsRepository {
  constructor(@Inject(MAIN_DB) private readonly db: MainDb) {}

  /** Stores a report with a fresh reference code, retrying on the rare code collision. */
  async insert(input: NewReport): Promise<{ refCode: string }> {
    for (let attempt = 1; ; attempt++) {
      const refCode = newRefCode();
      try {
        await this.db.insert(report).values({
          id: input.id,
          refCode,
          deviceKey: input.deviceKey,
          municipalityId: input.municipalityId,
          location: geoPoint(input.location),
          description: input.description,
          category: input.category,
          locale: input.locale,
          photos: input.photos,
          separate: input.separate,
          followEmail: input.followEmail,
          status: input.status,
        });
        return { refCode };
      } catch (error) {
        const code = (error as { cause?: { code?: string; constraint?: string } }).cause;
        const collided =
          code?.code === UNIQUE_VIOLATION && code.constraint === 'report_ref_code_key';
        if (!collided || attempt >= REF_CODE_ATTEMPTS) throw error;
      }
    }
  }

  /** One device's reports, newest first, with the progress of the issue each joined. */
  async listByDevice(deviceKey: string, limit: number, afterId?: string) {
    return this.db
      .select({
        id: report.id,
        refCode: report.refCode,
        status: report.status,
        municipalityId: report.municipalityId,
        issueStatus: issueIndex.status,
        heldBack: issueIndex.heldBack,
        issueId: issueIndex.issueId,
        titleEn: issueIndex.titleEn,
        titleAr: issueIndex.titleAr,
        titleFr: issueIndex.titleFr,
        titleI18n: issueIndex.titleI18n,
        createdAt: report.createdAt,
      })
      .from(report)
      .leftJoin(
        issueIndex,
        and(
          eq(issueIndex.municipalityId, report.municipalityId),
          eq(issueIndex.issueId, report.issueId),
        ),
      )
      .where(
        afterId === undefined
          ? eq(report.deviceKey, deviceKey)
          : and(eq(report.deviceKey, deviceKey), lt(report.id, afterId)),
      )
      .orderBy(desc(report.id))
      .limit(limit + 1);
  }

  async countUnassigned(): Promise<number> {
    const [row] = await this.db
      .select({ count: sql<number>`count(*)::int` })
      .from(report)
      .where(eq(report.status, 'unassigned'));
    return row?.count ?? 0;
  }

  countGivenUp(): Promise<number> {
    return countReportsGivenUp(this.db);
  }

  listUnassigned(limit: number, afterId?: string): Promise<UnassignedReport[]> {
    return listUnassignedReports(this.db, limit + 1, afterId);
  }
}
