import { Inject, Injectable } from '@nestjs/common';
import {
  IS_PUBLIC_ISSUE,
  afterCursor,
  and,
  asc,
  containsText,
  desc,
  eq,
  geoPoint,
  gte,
  inArray,
  isInOutline,
  isNotNull,
  latLngOf,
  mainSchema,
  municipalitySchema,
  sql,
  type MainDb,
  type MunicipalityDb,
  type SQL,
} from '@nit/db';
import {
  DUPLICATE_RADIUS_METERS,
  REPORT_DAY_TIME_ZONE,
  ISSUE_SEVERITIES,
  ISSUE_STATUSES,
  PUBLIC_STATUSES,
  URGENT_SEVERITIES,
  isOpen,
  type MapQuery,
  type NearbyQuery,
  type PublicIssueListQuery,
  type PublicIssueSort,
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
const IS_PUBLIC = IS_PUBLIC_ISSUE;

/** 0 for the mildest severity, 3 for critical. */
const SEVERITY_RANK = sql<number>`array_position(array[${sql.raw(
  ISSUE_SEVERITIES.map((severity) => `'${severity}'`).join(', '),
)}], ${issueIndex.severity})`.mapWith(Number);

/** What each sort goes by, largest first. The ID comes last, so the order is total. */
const SORT_KEYS = {
  newest: [issueIndex.issueId],
  most_upvoted: [issueIndex.upvoteCount, issueIndex.issueId],
  severity: [SEVERITY_RANK, issueIndex.issueId],
} satisfies Record<PublicIssueSort, unknown>;

const countOf = (condition: SQL) =>
  sql<number>`count(${issueIndex.issueId}) filter (where ${condition})::int`;
const STATUS_COUNTS = {
  reported: countOf(eq(issueIndex.status, 'reported')),
  acknowledged: countOf(eq(issueIndex.status, 'acknowledged')),
  in_progress: countOf(eq(issueIndex.status, 'in_progress')),
  resolved: countOf(eq(issueIndex.status, 'resolved')),
};

const ofMunicipality = (id?: string) => (id ? eq(issueIndex.municipalityId, id) : undefined);

export type PublicIssueRow = NonNullable<Awaited<ReturnType<OverviewRepository['findPublic']>>>;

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
          // Starts with the index predicate so the planner can use the partial index.
          IS_PUBLIC,
          query.status ? inArray(issueIndex.status, query.status) : undefined,
          sql`${issueIndex.location} && ST_MakeEnvelope(${minLng}, ${minLat}, ${maxLng}, ${maxLat}, 4326)::geography`,
        ),
      )
      .orderBy(desc(issueIndex.reportedAt))
      .limit(limit + 1);
  }

  /** Public issues, one page of the list residents browse. */
  async list(query: PublicIssueListQuery & { outline?: string }) {
    const keys = SORT_KEYS[query.sort];
    return this.db
      .select({ ...PUBLIC_COLUMNS, severityRank: SEVERITY_RANK })
      .from(issueIndex)
      .where(
        and(
          IS_PUBLIC,
          query.municipalityId ? eq(issueIndex.municipalityId, query.municipalityId) : undefined,
          query.outline ? isInOutline(query.outline, issueIndex.location) : undefined,
          query.status ? inArray(issueIndex.status, query.status) : undefined,
          query.category ? inArray(issueIndex.category, query.category) : undefined,
          query.severity ? inArray(issueIndex.severity, query.severity) : undefined,
          query.ids ? inArray(issueIndex.issueId, query.ids) : undefined,
          query.search
            ? containsText(
                [issueIndex.titleEn, issueIndex.titleAr, issueIndex.titleFr, issueIndex.refCode],
                query.search,
              )
            : undefined,
          query.cursor ? afterCursor(keys, query.cursor, 'desc') : undefined,
        ),
      )
      .orderBy(...keys.map((key) => desc(key)))
      .limit(query.limit + 1);
  }

  /** How many public issues are in each status, and their upvotes together. */
  async stats(municipalityId?: string) {
    const [row] = await this.db
      .select({
        ...STATUS_COUNTS,
        upvotes: sql<number>`coalesce(sum(${issueIndex.upvoteCount}), 0)::int`,
      })
      .from(issueIndex)
      .where(
        and(IS_PUBLIC, municipalityId ? eq(issueIndex.municipalityId, municipalityId) : undefined),
      );
    return row!;
  }

  /** Public issues per category, the largest first. */
  async categoryCounts(municipalityId?: string) {
    return this.db
      .select({ category: issueIndex.category, count: sql<number>`count(*)::int` })
      .from(issueIndex)
      .where(and(IS_PUBLIC, ofMunicipality(municipalityId)))
      .groupBy(issueIndex.category)
      .orderBy(desc(sql`count(*)`), asc(issueIndex.category));
  }

  /** Public issues per day in Lebanon, by when they were reported or resolved, since `since`. */
  async dailyCounts(column: 'reportedAt' | 'resolvedAt', since: Date, municipalityId?: string) {
    const day = sql<string>`to_char(${issueIndex[column]} at time zone ${sql.raw(`'${REPORT_DAY_TIME_ZONE}'`)}, 'YYYY-MM-DD')`;
    return this.db
      .select({ date: day, count: sql<number>`count(*)::int` })
      .from(issueIndex)
      .where(and(IS_PUBLIC, ofMunicipality(municipalityId), gte(issueIndex[column], since)))
      .groupBy(day);
  }

  /** One issue the public may see (never rejected, duplicate or held back), or null. */
  async findPublic(issueId: string) {
    const [row] = await this.db
      .select({ ...PUBLIC_COLUMNS, resolvedAt: issueIndex.resolvedAt })
      .from(issueIndex)
      .where(and(eq(issueIndex.issueId, issueId), IS_PUBLIC))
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
        ...PUBLIC_COLUMNS,
        distanceMeters: sql<number>`round(ST_Distance(${issueIndex.location}, ${point}))::int`,
      })
      .from(issueIndex)
      .where(
        and(
          IS_PUBLIC,
          inArray(issueIndex.status, PUBLIC_OPEN),
          query.category ? eq(issueIndex.category, query.category) : undefined,
          sql`ST_DWithin(${issueIndex.location}, ${point}, ${DUPLICATE_RADIUS_METERS})`,
        ),
      )
      .orderBy(sql`${issueIndex.location} <-> ${point}`)
      .limit(limit);
  }

  /** Per active municipality: issues by status, urgent, needing review, oldest open. */
  async perMunicipality() {
    return this.db
      .select({
        municipalityId: municipality.id,
        ...STATUS_COUNTS,
        open: countOf(inArray(issueIndex.status, OPEN)),
        urgent: countOf(
          sql`${inArray(issueIndex.status, OPEN)} and ${inArray(issueIndex.severity, [...URGENT_SEVERITIES])}`,
        ),
        needsReview: countOf(
          sql`${issueIndex.needsReview} and ${inArray(issueIndex.status, OPEN)}`,
        ),
        resolvedLast30Days: countOf(sql`${issueIndex.resolvedAt} > now() - interval '30 days'`),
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
