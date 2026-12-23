import { Inject, Injectable } from '@nestjs/common';
import {
  and,
  asc,
  desc,
  eq,
  geoPoint,
  inArray,
  isNotNull,
  latLngOf,
  mainSchema,
  municipalitySchema,
  sql,
  type MainDb,
  type MunicipalityDb,
} from '@nit/db';
import {
  DUPLICATE_RADIUS_METERS,
  ISSUE_STATUSES,
  PUBLIC_STATUSES,
  isOpen,
  type MapQuery,
  type NearbyQuery,
} from '@nit/shared';
import { MAIN_DB } from '../../infra/database/database.module.js';

const { issueIndex, municipality } = mainSchema;
const { issueEvent, issueMedia } = municipalitySchema;

const PUBLIC_COLUMNS = {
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
};
const OPEN = ISSUE_STATUSES.filter(isOpen);
const PUBLIC_OPEN = PUBLIC_STATUSES.filter(isOpen);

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
      .select(PUBLIC_COLUMNS)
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

  /** One issue the public may see (never rejected or duplicate), or null. */
  async findPublic(issueId: string) {
    const [row] = await this.db
      .select({ ...PUBLIC_COLUMNS, resolvedAt: issueIndex.resolvedAt })
      .from(issueIndex)
      .where(and(eq(issueIndex.issueId, issueId), inArray(issueIndex.status, [...PUBLIC_STATUSES])))
      .limit(1);
    return row ?? null;
  }

  /** The statuses an issue reached, oldest first (from its municipality's database). */
  async statusTimeline(db: MunicipalityDb, issueId: string, limit = 50) {
    return db
      .select({ status: issueEvent.toStatus, at: issueEvent.createdAt })
      .from(issueEvent)
      .where(and(eq(issueEvent.issueId, issueId), isNotNull(issueEvent.toStatus)))
      .orderBy(asc(issueEvent.id))
      .limit(limit);
  }

  /** Photos staff took of the fix. Residents' report photos are never public. */
  async resolutionPhotos(db: MunicipalityDb, issueId: string) {
    return db
      .select({ path: issueMedia.path, contentType: issueMedia.contentType })
      .from(issueMedia)
      .where(and(eq(issueMedia.issueId, issueId), eq(issueMedia.kind, 'resolution')))
      .orderBy(asc(issueMedia.createdAt), asc(issueMedia.id));
  }

  /**
   * Open public issues within the duplicate radius of a point, nearest first: what a
   * resident is about to report may already be there. Uses the partial GIST index.
   */
  async nearby(query: NearbyQuery, limit: number) {
    const point = geoPoint(query);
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
        distanceMeters: sql<number>`round(ST_Distance(${issueIndex.location}, ${point}))::int`,
      })
      .from(issueIndex)
      .where(
        and(
          inArray(issueIndex.status, [...PUBLIC_STATUSES]),
          inArray(issueIndex.status, PUBLIC_OPEN),
          query.category ? eq(issueIndex.category, query.category) : undefined,
          sql`ST_DWithin(${issueIndex.location}, ${point}, ${DUPLICATE_RADIUS_METERS})`,
        ),
      )
      .orderBy(sql`${issueIndex.location} <-> ${point}`)
      .limit(limit);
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
