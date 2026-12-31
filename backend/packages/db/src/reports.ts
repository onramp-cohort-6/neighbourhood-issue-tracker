import { REPORT_MAX_ATTEMPTS, REPORT_STUCK_AFTER_SECONDS } from '@nit/shared';
import { and, asc, eq, gte, lt, sql } from 'drizzle-orm';
import type { MainDb } from './client.js';
import { report } from './main/schema.js';

/**
 * REPORTS THAT DID NOT BECOME AN ISSUE
 *
 * A report stays `received` while its job is lost or keeps failing (its municipality's
 * database is down, for example). `report.attempts` counts the jobs that started on it.
 * The sweep runs it again, each time after twice as long, and after
 * `REPORT_MAX_ATTEMPTS` jobs it is given up on: it stays `received` for a person.
 */

/**
 * Reports whose next job is due, oldest first. The first comes
 * `REPORT_STUCK_AFTER_SECONDS` after the report was sent, and each later one when the
 * report is twice as old as it was for the one before: 2, 4, 8 ... minutes.
 */
export function findReportsToRunAgain(
  mainDb: MainDb,
  limit: number,
): Promise<{ id: string; attempts: number }[]> {
  const dueAfterSeconds = sql`${REPORT_STUCK_AFTER_SECONDS} * power(2, greatest(${report.attempts} - 1, 0))`;
  return mainDb
    .select({ id: report.id, attempts: report.attempts })
    .from(report)
    .where(
      and(
        eq(report.status, 'received'),
        lt(report.attempts, REPORT_MAX_ATTEMPTS),
        lt(report.createdAt, sql`now() - make_interval(secs => ${dueAfterSeconds})`),
      ),
    )
    .orderBy(asc(report.createdAt))
    .limit(limit);
}

/** Reports that were given up on: still `received` after their last job. */
export async function countReportsGivenUp(mainDb: MainDb): Promise<number> {
  const [row] = await mainDb
    .select({ count: sql<number>`count(*)::int` })
    .from(report)
    .where(and(eq(report.status, 'received'), gte(report.attempts, REPORT_MAX_ATTEMPTS)));
  return row?.count ?? 0;
}
