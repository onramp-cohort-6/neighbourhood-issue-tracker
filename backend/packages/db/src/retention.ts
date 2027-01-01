import { ISSUE_STATUSES, REPORT_MAX_ATTEMPTS, isOpen } from '@nit/shared';
import { and, eq, gte, inArray, lt, or, sql } from 'drizzle-orm';
import type { MainDb, MunicipalityDb } from './client.js';
import { issueIndex, report } from './main/schema.js';
import { issue, issueMedia } from './municipality/schema.js';

/**
 * RETENTION
 *
 * What the daily cleanup deletes once `REPORT_RETENTION_DAYS` and `PHOTO_RETENTION_DAYS`
 * are set. Only rows go here: the photo files follow in the same cleanup, when neither a
 * report nor an issue points to them any more (`OrphanPhotosService`).
 */

const CLOSED = ISSUE_STATUSES.filter((status) => !isOpen(status));

/**
 * Deletes the reports whose issue is closed and has not changed since `before`, and those
 * given up on that came in before it. The issue stays, with the number of reports behind it;
 * the device, the place and the words of the resident who sent the report are gone. An
 * unassigned report is kept: a municipality may still get it.
 */
export async function deleteOldReports(mainDb: MainDb, before: Date): Promise<number> {
  const result = await mainDb
    .delete(report)
    .where(
      or(
        and(
          eq(report.status, 'received'),
          gte(report.attempts, REPORT_MAX_ATTEMPTS),
          lt(sql`coalesce(${report.adoptedAt}, ${report.createdAt})`, before),
        ),
        sql`exists (select 1 from ${issueIndex} where ${and(
          eq(issueIndex.municipalityId, report.municipalityId),
          eq(issueIndex.issueId, report.issueId),
          inArray(issueIndex.status, CLOSED),
          lt(issueIndex.updatedAt, before),
        )})`,
      ),
    );
  return result.rowCount ?? 0;
}

/** Takes the photos, the resident's and the staff's, off issues closed and unchanged since. */
export async function deletePhotosOfClosedIssues(
  db: MunicipalityDb,
  before: Date,
): Promise<number> {
  const result = await db
    .delete(issueMedia)
    .where(
      sql`exists (select 1 from ${issue} where ${and(
        eq(issue.id, issueMedia.issueId),
        inArray(issue.status, CLOSED),
        lt(issue.updatedAt, before),
      )})`,
    );
  return result.rowCount ?? 0;
}
