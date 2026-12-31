import {
  REPORT_MAX_ATTEMPTS,
  REPORT_STUCK_AFTER_SECONDS,
  type MunicipalityStatus,
  type UnassignedReport,
} from '@nit/shared';
import { and, asc, eq, gte, isNotNull, lt, or, sql } from 'drizzle-orm';
import type { MainDb } from './client.js';
import { toLocalizedText } from './localized.js';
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
 *
 * A report from the unassigned pool is as old as its adoption here, and its first job is due
 * at once. Counted from when it was sent, all its jobs would be due together, and an outage
 * of half an hour would use them up.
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
        or(
          and(isNotNull(report.adoptedAt), eq(report.attempts, 0)),
          sql`coalesce(${report.adoptedAt}, ${report.createdAt}) < now() - make_interval(secs => ${dueAfterSeconds})`,
        ),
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

/**
 * REPORTS NO MUNICIPALITY COVERS
 *
 * A report sent from outside every outline is `unassigned`. Outlines change: a
 * municipality joins, is activated, or has its outline corrected. The worker's sweep
 * then hands the waiting reports over, and the platform admin can see which ones wait.
 */

/**
 * Hands each unassigned report to the active municipality whose outline now covers its
 * place (the smallest when several do, as at intake). The report is `received` again
 * with no job counted, so the sweep that follows runs it like a new one. Returns what
 * it handed over; a report is handed over once.
 */
export async function adoptUnassignedReports(
  mainDb: MainDb,
  limit = 500,
): Promise<{ id: string; municipalityId: string }[]> {
  const result = await mainDb.execute<{ id: string; municipality_id: string }>(sql`
    with covered as (
      select r.id, m.id as municipality_id
      from report r
      cross join lateral (
        select id
        from municipality
        where status = 'active' and ST_Covers(boundary, r.location)
        order by ST_Area(boundary) asc, id asc
        limit 1
      ) m
      where r.status = 'unassigned'
      order by r.created_at asc
      limit ${limit}
      for update of r skip locked
    )
    update report r
    set municipality_id = covered.municipality_id, status = 'received', attempts = 0, last_error = null,
        adopted_at = now()
    from covered
    where r.id = covered.id
    returning r.id, r.municipality_id
  `);
  return result.rows.map((row) => ({ id: row.id, municipalityId: row.municipality_id }));
}

interface UnassignedRow extends Record<string, unknown> {
  id: string;
  ref_code: string;
  lat: number;
  lng: number;
  created_at: Date | string;
  nearest_id: string | null;
  en: string | null;
  ar: string | null;
  fr: string | null;
  i18n: Record<string, string> | null;
  nearest_status: MunicipalityStatus | null;
  distance: number | null;
}

/**
 * The unassigned reports, newest first (IDs sort by time), each with the municipality
 * whose outline is nearest, of any status. `afterId` is the last ID of the page before.
 */
export async function listUnassignedReports(
  mainDb: MainDb,
  limit: number,
  afterId?: string,
): Promise<UnassignedReport[]> {
  const result = await mainDb.execute<UnassignedRow>(sql`
    select r.id, r.ref_code, r.created_at,
           ST_Y(r.location::geometry) as lat, ST_X(r.location::geometry) as lng,
           n.id as nearest_id, n.name_en as en, n.name_ar as ar, n.name_fr as fr,
           n.name_i18n as i18n, n.status as nearest_status, n.distance
    from report r
    left join lateral (
      select m.id, m.name_en, m.name_ar, m.name_fr, m.name_i18n, m.status,
             ST_Distance(m.boundary, r.location) as distance
      from municipality m
      where m.boundary is not null
      order by distance asc, m.id asc
      limit 1
    ) n on true
    where r.status = 'unassigned' ${afterId === undefined ? sql`` : sql`and r.id < ${afterId}`}
    order by r.id desc
    limit ${limit}
  `);
  return result.rows.map((row) => ({
    reportId: row.id,
    refCode: row.ref_code,
    location: { lat: Number(row.lat), lng: Number(row.lng) },
    submittedAt: new Date(row.created_at).toISOString(),
    nearest:
      row.nearest_id === null || row.nearest_status === null
        ? null
        : {
            municipalityId: row.nearest_id,
            name: toLocalizedText({ en: row.en, ar: row.ar, fr: row.fr, i18n: row.i18n ?? {} }),
            status: row.nearest_status,
            distanceMeters: Math.round(Number(row.distance ?? 0)),
          },
  }));
}
