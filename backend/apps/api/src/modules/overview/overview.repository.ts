import { Inject, Injectable } from '@nestjs/common';
import { and, desc, eq, inArray, latLngOf, mainSchema, sql, type MainDb } from '@nit/db';
import { ISSUE_STATUSES, PUBLIC_STATUSES, isOpen, type MapQuery } from '@nit/shared';
import { MAIN_DB } from '../../infra/database/database.module.js';

const { issueIndex, municipality } = mainSchema;
const OPEN = ISSUE_STATUSES.filter(isOpen);

/**
 * Platform-wide reads. All of them hit the issue index in the main database, never a
 * municipality database: one query covers every municipality.
 */
@Injectable()
export class OverviewRepository {
  constructor(@Inject(MAIN_DB) private readonly db: MainDb) {}

  /** Public issues inside a box, newest first. Uses the partial GIST index. */
  async inBox(query: MapQuery, limit: number) {
    const { minLng, minLat, maxLng, maxLat } = query.bbox;
    return this.db
      .select({
        id: issueIndex.issueId,
        municipalityId: issueIndex.municipalityId,
        refCode: issueIndex.refCode,
        status: issueIndex.status,
        category: issueIndex.category,
        severity: issueIndex.severity,
        titleEn: issueIndex.titleEn,
        titleAr: issueIndex.titleAr,
        titleFr: issueIndex.titleFr,
        titleI18n: issueIndex.titleI18n,
        ...latLngOf(issueIndex.location),
        upvoteCount: issueIndex.upvoteCount,
        reportedAt: issueIndex.reportedAt,
      })
      .from(issueIndex)
      .where(
        and(
          // Repeats the index predicate so the planner can use the partial index.
          inArray(issueIndex.status, [...PUBLIC_STATUSES]),
          query.status ? inArray(issueIndex.status, query.status) : undefined,
          sql`${issueIndex.location} && ST_MakeEnvelope(${minLng}, ${minLat}, ${maxLng}, ${maxLat}, 4326)::geography`,
        ),
      )
      .orderBy(desc(issueIndex.reportedAt))
      .limit(limit + 1);
  }

  /** Per active municipality: open, needing review, resolved lately, oldest open. */
  async perMunicipality() {
    return this.db
      .select({
        municipalityId: municipality.id,
        open: sql<number>`count(${issueIndex.issueId}) filter (where ${inArray(issueIndex.status, OPEN)})::int`,
        needsReview: sql<number>`count(${issueIndex.issueId}) filter (where ${issueIndex.needsReview} and ${inArray(issueIndex.status, OPEN)})::int`,
        resolvedLast30Days: sql<number>`count(${issueIndex.issueId}) filter (where ${issueIndex.resolvedAt} > now() - interval '30 days')::int`,
        oldestOpenAt: sql<
          string | null
        >`min(${issueIndex.reportedAt}) filter (where ${inArray(issueIndex.status, OPEN)})`,
      })
      .from(municipality)
      .leftJoin(issueIndex, eq(issueIndex.municipalityId, municipality.id))
      .where(eq(municipality.status, 'active'))
      .groupBy(municipality.id)
      .orderBy(municipality.id);
  }

  async activeMunicipalityIds(): Promise<string[]> {
    const rows = await this.db
      .select({ id: municipality.id })
      .from(municipality)
      .where(eq(municipality.status, 'active'));
    return rows.map((row) => row.id);
  }
}
