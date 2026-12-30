import { Inject, Injectable } from '@nestjs/common';
import {
  afterKeys,
  and,
  areaIdAt,
  asc,
  containsText,
  desc,
  eq,
  inArray,
  isInArea,
  latLngOf,
  mainSchema,
  municipalitySchema,
  newId,
  or,
  sql,
  type MainDb,
  type MunicipalityDb,
  type MunicipalityExecutor,
  type MunicipalityTx,
  type SQL,
  type SortKey,
  type StoredPhoto,
} from '@nit/db';
import {
  DASHBOARD_ACTIVITY_LIMIT,
  DASHBOARD_ACTIVITY_TYPES,
  ISSUE_SEVERITIES,
  ISSUE_STATUSES,
  isOpen,
  type IssueListQuery,
  type IssueSort,
  type IssueStatus,
} from '@nit/shared';
import { MAIN_DB } from '../../infra/database/database.module.js';

const { issue, issueEvent, issueMedia, issueReport } = municipalitySchema;
const { report } = mainSchema;

/**
 * Which issues a caller may see. A field officer sees the issues routed to their field
 * role and the ones assigned to them; a manager (scope `null`) sees the municipality.
 */
export type IssueScope = { accountId: string; fieldRoleId: string | null } | null;

const OPEN_STATUSES = ISSUE_STATUSES.filter(isOpen);

const summaryColumns = {
  id: issue.id,
  refCode: issue.refCode,
  status: issue.status,
  category: issue.category,
  severity: issue.severity,
  titleEn: issue.titleEn,
  titleAr: issue.titleAr,
  titleFr: issue.titleFr,
  titleI18n: issue.titleI18n,
  ...latLngOf(issue.location),
  upvoteCount: issue.upvoteCount,
  priorityScore: issue.priorityScore,
  fieldRoleId: issue.fieldRoleId,
  assigneeId: issue.assigneeId,
  // Asked now, from the outlines as they are: no issue stores its area.
  areaId: areaIdAt(issue.location),
  needsReview: issue.needsReview,
  heldBack: issue.heldBack,
  version: issue.version,
  reportedAt: issue.reportedAt,
  updatedAt: issue.updatedAt,
};

const detailColumns = {
  ...summaryColumns,
  titleMt: issue.titleMt,
  descriptionEn: issue.descriptionEn,
  descriptionAr: issue.descriptionAr,
  descriptionFr: issue.descriptionFr,
  descriptionI18n: issue.descriptionI18n,
  descriptionMt: issue.descriptionMt,
  residentCategory: issue.residentCategory,
  resolvedAt: issue.resolvedAt,
  hazards: issue.hazards,
  confirmedAt: issue.confirmedAt,
  stillThereYes: issue.stillThereYes,
  stillThereNo: issue.stillThereNo,
  stillThereAnswerAt: issue.stillThereAnswerAt,
};

/** 1 for the mildest severity, 4 for critical. */
const SEVERITY_RANK = sql<number>`array_position(array[${sql.raw(
  ISSUE_SEVERITIES.map((severity) => `'${severity}'`).join(', '),
)}], ${issue.severity})`.mapWith(Number);

/**
 * The keys of each sort, first to last. The last one is unique, so the order is total.
 * By priority, many issues share a score (every one on the life-safety floor has 90):
 * among them the more severe comes first, then the more supported, then the one that
 * has waited longest (IDs sort by time).
 */
const SORTS: Record<IssueSort, readonly SortKey[]> = {
  newest: [{ by: issue.id, direction: 'desc' }],
  oldest: [{ by: issue.id, direction: 'asc' }],
  most_upvoted: [
    { by: issue.upvoteCount, direction: 'desc' },
    { by: issue.id, direction: 'desc' },
  ],
  priority: [
    { by: issue.priorityScore, direction: 'desc' },
    { by: SEVERITY_RANK, direction: 'desc' },
    { by: issue.upvoteCount, direction: 'desc' },
    { by: issue.id, direction: 'asc' },
  ],
};

export type IssueSummaryRow = Awaited<ReturnType<IssuesRepository['list']>>[number];
export type IssueDetailRow = NonNullable<Awaited<ReturnType<IssuesRepository['find']>>>;

function scopeCondition(scope: IssueScope): SQL | undefined {
  if (scope === null) return undefined;
  return scope.fieldRoleId
    ? or(eq(issue.fieldRoleId, scope.fieldRoleId), eq(issue.assigneeId, scope.accountId))
    : eq(issue.assigneeId, scope.accountId);
}

/** SQL for issues in one municipality database. */
@Injectable()
export class IssuesRepository {
  constructor(@Inject(MAIN_DB) private readonly mainDb: MainDb) {}

  /**
   * Both issues of a merge, locked in ID order so two merges of the same pair in
   * opposite directions cannot deadlock.
   */
  async lockPair(tx: MunicipalityTx, ids: [string, string], scope: IssueScope) {
    const rows = await tx
      .select(detailColumns)
      .from(issue)
      .where(and(inArray(issue.id, ids), scopeCondition(scope)))
      .orderBy(asc(issue.id))
      .for('update');
    return new Map(rows.map((row) => [row.id, row]));
  }

  /** Moves the reports of one issue to another: in this database, then in the main one. */
  async moveReports(tx: MunicipalityTx, fromId: string, toId: string): Promise<void> {
    await tx.update(issueReport).set({ issueId: toId }).where(eq(issueReport.issueId, fromId));
  }

  /** "My reports" follows the kept issue. Run after the merge is committed. */
  async moveReportsInMain(fromId: string, toId: string): Promise<void> {
    await this.mainDb.update(report).set({ issueId: toId }).where(eq(report.issueId, fromId));
  }

  /** Bumps the kept issue's count by the merged issue's supporters and reports. */
  async addUpvotes(tx: MunicipalityTx, id: string, count: number): Promise<void> {
    await tx
      .update(issue)
      .set({
        upvoteCount: sql`${issue.upvoteCount} + ${count}`,
        version: sql`${issue.version} + 1`,
        updatedAt: sql`now()`,
      })
      .where(eq(issue.id, id));
  }

  async list(db: MunicipalityDb, query: IssueListQuery, scope: IssueScope, accountId: string) {
    const sort = SORTS[query.sort];
    const conditions: (SQL | undefined)[] = [
      scopeCondition(scope),
      query.status ? inArray(issue.status, query.status) : undefined,
      query.category ? inArray(issue.category, query.category) : undefined,
      query.severity ? inArray(issue.severity, query.severity) : undefined,
      query.fieldRoleId ? eq(issue.fieldRoleId, query.fieldRoleId) : undefined,
      query.areaId ? isInArea(query.areaId, issue.location) : undefined,
      query.assignedToMe ? eq(issue.assigneeId, accountId) : undefined,
      query.needsReview === undefined ? undefined : eq(issue.needsReview, query.needsReview),
      query.search
        ? containsText([issue.titleEn, issue.titleAr, issue.titleFr, issue.refCode], query.search)
        : undefined,
      query.cursor ? afterKeys(sort, query.cursor) : undefined,
    ];
    return db
      .select(summaryColumns)
      .from(issue)
      .where(and(...conditions))
      .orderBy(...sort.map((key) => (key.direction === 'desc' ? desc(key.by) : asc(key.by))))
      .limit(query.limit + 1);
  }

  /** Cursor values of a row for the given sort. */
  cursorOf(row: IssueSummaryRow, sort: IssueSort): (string | number)[] {
    if (sort === 'most_upvoted') return [row.upvoteCount, row.id];
    if (sort === 'priority') {
      const severityRank = ISSUE_SEVERITIES.indexOf(row.severity) + 1;
      return [row.priorityScore, severityRank, row.upvoteCount, row.id];
    }
    return [row.id];
  }

  async find(db: MunicipalityExecutor, id: string, scope: IssueScope) {
    const [row] = await db
      .select(detailColumns)
      .from(issue)
      .where(and(eq(issue.id, id), scopeCondition(scope)))
      .limit(1);
    return row ?? null;
  }

  async media(db: MunicipalityDb, issueId: string) {
    return db
      .select({
        id: issueMedia.id,
        kind: issueMedia.kind,
        path: issueMedia.path,
        contentType: issueMedia.contentType,
      })
      .from(issueMedia)
      .where(eq(issueMedia.issueId, issueId))
      .orderBy(asc(issueMedia.createdAt), asc(issueMedia.id));
  }

  async history(db: MunicipalityDb, issueId: string, limit = 50) {
    return db
      .select()
      .from(issueEvent)
      .where(eq(issueEvent.issueId, issueId))
      .orderBy(desc(issueEvent.id))
      .limit(limit);
  }

  /**
   * Optimistic update: applies only if the issue still has `version`, and bumps it.
   * Returns false when someone else changed it first.
   */
  async updateIfVersion(
    tx: MunicipalityTx,
    id: string,
    version: number,
    set: Partial<typeof issue.$inferInsert>,
  ): Promise<boolean> {
    const updated = await tx
      .update(issue)
      .set({ ...set, version: sql`${issue.version} + 1`, updatedAt: sql`now()` })
      .where(and(eq(issue.id, id), eq(issue.version, version)))
      .returning({ id: issue.id });
    return updated.length === 1;
  }

  async addMedia(
    tx: MunicipalityTx,
    issueId: string,
    kind: 'report' | 'resolution',
    photos: readonly StoredPhoto[],
  ): Promise<void> {
    if (photos.length === 0) return;
    await tx.insert(issueMedia).values(
      photos.map((photo) => ({
        id: newId('media'),
        issueId,
        kind,
        path: photo.path,
        contentType: photo.contentType,
        bytes: photo.bytes,
      })),
    );
  }

  /**
   * Counts for the dashboard. The five queries share one connection and one snapshot:
   * run in parallel they took four of the municipality's five connections, so two
   * dashboards opening at once filled the pool.
   */
  async summary(db: MunicipalityDb, scope: IssueScope) {
    return db.transaction((tx) => this.summaryIn(tx, scope), {
      isolationLevel: 'repeatable read',
      accessMode: 'read only',
    });
  }

  private async summaryIn(db: MunicipalityDb, scope: IssueScope) {
    const where = scopeCondition(scope);
    const open = inArray(issue.status, OPEN_STATUSES);
    const resolvedLately = sql`${issue.resolvedAt} > now() - interval '30 days'`;
    const reportedLately = sql`${issue.reportedAt} > now() - interval '30 days'`;
    const hoursToResolve = sql`extract(epoch from ${issue.resolvedAt} - ${issue.reportedAt}) / 3600`;
    const [byStatus, byCategory, bySeverity, totals, activity] = await Promise.all([
      db
        .select({ key: issue.status, count: sql<number>`count(*)::int` })
        .from(issue)
        .where(where)
        .groupBy(issue.status),
      db
        .select({ key: issue.category, count: sql<number>`count(*)::int` })
        .from(issue)
        .where(and(where, open))
        .groupBy(issue.category),
      db
        .select({ key: issue.severity, count: sql<number>`count(*)::int` })
        .from(issue)
        .where(and(where, open))
        .groupBy(issue.severity),
      db
        .select({
          needsReview: sql<number>`count(*) filter (where ${issue.needsReview} and ${issue.status} in ('reported', 'acknowledged', 'in_progress'))::int`,
          resolved30: sql<number>`count(*) filter (where ${resolvedLately})::int`,
          medianHours: sql<
            number | null
          >`percentile_cont(0.5) within group (order by ${hoursToResolve}) filter (where ${resolvedLately})`,
          averageHours: sql<
            number | null
          >`(avg(${hoursToResolve}) filter (where ${resolvedLately}))::float8`,
          // A rejected report was no issue and a duplicate lives on in another one:
          // neither is something to resolve.
          reportedLately: sql<number>`count(*) filter (where ${reportedLately} and ${issue.status} not in ('rejected', 'duplicate'))::int`,
          resolvedOfThose: sql<number>`count(*) filter (where ${reportedLately} and ${issue.status} = 'resolved')::int`,
        })
        .from(issue)
        .where(where),
      // Newest first by the entry's own ID, which is the primary key: the newest few
      // are read from its end.
      db
        .select({
          id: issueEvent.id,
          type: issueEvent.type,
          fromStatus: issueEvent.fromStatus,
          toStatus: issueEvent.toStatus,
          actorType: issueEvent.actorType,
          at: issueEvent.createdAt,
          issueId: issue.id,
          refCode: issue.refCode,
          category: issue.category,
          titleEn: issue.titleEn,
          titleAr: issue.titleAr,
          titleFr: issue.titleFr,
          titleI18n: issue.titleI18n,
        })
        .from(issueEvent)
        .innerJoin(issue, eq(issue.id, issueEvent.issueId))
        .where(and(where, inArray(issueEvent.type, DASHBOARD_ACTIVITY_TYPES)))
        .orderBy(desc(issueEvent.id))
        .limit(DASHBOARD_ACTIVITY_LIMIT),
    ]);
    return { byStatus, byCategory, bySeverity, totals: totals[0], activity };
  }

  /** Statuses an issue can be in while it still counts as open. */
  static readonly OPEN_STATUSES: readonly IssueStatus[] = OPEN_STATUSES;
}
