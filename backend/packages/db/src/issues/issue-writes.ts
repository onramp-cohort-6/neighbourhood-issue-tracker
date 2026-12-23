import {
  DUPLICATE_RADIUS_METERS,
  DUPLICATE_WINDOW_DAYS,
  type ActorType,
  type IssueCategory,
  type IssueEventType,
  type IssueSeverity,
  type IssueStatus,
  type LocalizedText,
  type PhotoContentType,
  DAY_MS,
  isOpen,
} from '@nit/shared';
import { and, eq, gte, inArray, sql } from 'drizzle-orm';
import type { MunicipalityDb } from '../client.js';
import { newId } from '../ids.js';
import { geoPoint, latLngOf } from '../keyset.js';
import { localizedFrom, toLocalizedColumns } from '../localized.js';
import { issue, issueEvent, issueMedia, issueReport, outbox } from '../municipality/schema.js';
import { refreshIssuePriority } from './issue-priority.js';

/**
 * WRITING ISSUES
 *
 * Every change to an issue goes through `recordIssueChange` inside the same
 * transaction: it appends the history entry and the outbox row. That is what keeps
 * the issue index in the main database complete: a change cannot commit without
 * its outbox row, and an outbox row cannot exist without its change.
 *
 * Used by the API (staff actions) and the worker (new reports, upvotes).
 */
export type MunicipalityTx = Parameters<Parameters<MunicipalityDb['transaction']>[0]>[0];
export type MunicipalityExecutor = MunicipalityDb | MunicipalityTx;

export const ISSUE_CHANGED_TOPIC = 'issue.changed';

/** The issue as the index stores it. Carried in the outbox payload. */
export interface IssueSnapshot {
  id: string;
  refCode: string;
  status: IssueStatus;
  category: IssueCategory;
  severity: IssueSeverity;
  title: { en: string | null; ar: string | null; fr: string | null; i18n: Record<string, string> };
  lat: number;
  lng: number;
  upvoteCount: number;
  needsReview: boolean;
  reportedAt: string;
  resolvedAt: string | null;
  updatedAt: string;
  version: number;
}

export interface NewIssueEvent {
  type: IssueEventType;
  actorType: ActorType;
  actorId?: string | null;
  fromStatus?: IssueStatus | null;
  toStatus?: IssueStatus | null;
  note?: string | null;
  data?: Record<string, unknown>;
}

export async function loadIssueSnapshot(
  db: MunicipalityExecutor,
  issueId: string,
): Promise<IssueSnapshot | null> {
  const [row] = await db
    .select({
      id: issue.id,
      refCode: issue.refCode,
      status: issue.status,
      category: issue.category,
      severity: issue.severity,
      en: issue.titleEn,
      ar: issue.titleAr,
      fr: issue.titleFr,
      i18n: issue.titleI18n,
      ...latLngOf(issue.location),
      upvoteCount: issue.upvoteCount,
      needsReview: issue.needsReview,
      reportedAt: issue.reportedAt,
      resolvedAt: issue.resolvedAt,
      updatedAt: issue.updatedAt,
      version: issue.version,
    })
    .from(issue)
    .where(eq(issue.id, issueId))
    .limit(1);
  if (!row) return null;
  const { en, ar, fr, i18n, reportedAt, resolvedAt, updatedAt, ...rest } = row;
  return {
    ...rest,
    title: { en, ar, fr, i18n },
    reportedAt: reportedAt.toISOString(),
    resolvedAt: resolvedAt?.toISOString() ?? null,
    updatedAt: updatedAt.toISOString(),
  };
}

/**
 * Appends history entries and the outbox row for an issue that was just written.
 * Must run in the transaction that changed the issue.
 */
export async function recordIssueChange(
  tx: MunicipalityTx,
  issueId: string,
  events: readonly NewIssueEvent[],
): Promise<IssueSnapshot> {
  if (events.length > 0) {
    await tx.insert(issueEvent).values(
      events.map((event) => ({
        issueId,
        type: event.type,
        actorType: event.actorType,
        actorId: event.actorId ?? null,
        fromStatus: event.fromStatus ?? null,
        toStatus: event.toStatus ?? null,
        note: event.note ?? null,
        data: event.data ?? {},
      })),
    );
  }
  // Whatever changed (an upvote, a severity) may have moved the issue in the queue.
  await refreshIssuePriority(tx, issueId);
  const snapshot = await loadIssueSnapshot(tx, issueId);
  if (!snapshot) throw new Error(`Issue ${issueId} vanished inside its own transaction`);
  await tx.insert(outbox).values({
    topic: ISSUE_CHANGED_TOPIC,
    aggregateId: issueId,
    payload: snapshot as unknown as Record<string, unknown>,
  });
  return snapshot;
}

export interface NewIssueFromReport {
  reportId: string;
  refCode: string;
  status: IssueStatus;
  category: IssueCategory;
  severity: IssueSeverity;
  title: LocalizedText;
  titleMachineTranslated?: readonly string[];
  description: LocalizedText | null;
  descriptionMachineTranslated?: readonly string[];
  location: { lat: number; lng: number };
  fieldRoleId: string | null;
  needsReview: boolean;
  reportedAt: Date;
  photos: readonly { path: string; contentType: PhotoContentType; bytes: number }[];
  /** Hazard codes the AI saw. They raise the priority. */
  hazards?: readonly string[];
  /** Extra history entries after "created", e.g. the AI rejecting it. */
  events?: readonly NewIssueEvent[];
}

/** The issue a report already became or was added to, if any. */
export async function findIssueOfReport(
  db: MunicipalityExecutor,
  reportId: string,
): Promise<{ issueId: string; original: boolean } | null> {
  const [row] = await db
    .select({ issueId: issueReport.issueId, original: issueReport.original })
    .from(issueReport)
    .where(eq(issueReport.reportId, reportId))
    .limit(1);
  return row ?? null;
}

/**
 * Creates an issue from a report, with its photos, history and outbox row.
 * Idempotent: if this report already became an issue, returns that one unchanged.
 */
export async function createIssueFromReport(
  tx: MunicipalityTx,
  input: NewIssueFromReport,
): Promise<{ issueId: string; created: boolean }> {
  const [existing] = await tx
    .select({ issueId: issueReport.issueId })
    .from(issueReport)
    .where(eq(issueReport.reportId, input.reportId))
    .limit(1);
  if (existing) return { issueId: existing.issueId, created: false };

  const issueId = newId('issue', input.reportedAt.getTime());
  const title = toLocalizedColumns(input.title);
  const description = input.description ? toLocalizedColumns(input.description) : null;

  await tx.insert(issue).values({
    id: issueId,
    refCode: input.refCode,
    status: input.status,
    category: input.category,
    severity: input.severity,
    titleEn: title.en,
    titleAr: title.ar,
    titleFr: title.fr,
    titleI18n: title.i18n,
    titleMt: [...(input.titleMachineTranslated ?? [])],
    descriptionEn: description?.en ?? null,
    descriptionAr: description?.ar ?? null,
    descriptionFr: description?.fr ?? null,
    descriptionI18n: description?.i18n ?? {},
    descriptionMt: [...(input.descriptionMachineTranslated ?? [])],
    location: geoPoint(input.location),
    fieldRoleId: input.fieldRoleId,
    needsReview: input.needsReview,
    hazards: [...(input.hazards ?? [])],
    reportedAt: input.reportedAt,
  });
  await tx.insert(issueReport).values({ reportId: input.reportId, issueId, original: true });
  if (input.photos.length > 0) {
    await tx.insert(issueMedia).values(
      input.photos.map((photo) => ({
        id: newId('media'),
        issueId,
        kind: 'report' as const,
        path: photo.path,
        contentType: photo.contentType,
        bytes: photo.bytes,
      })),
    );
  }
  await recordIssueChange(tx, issueId, [
    {
      type: 'created',
      actorType: 'resident',
      toStatus: 'reported',
      data: { reportId: input.reportId },
    },
    ...(input.events ?? []),
  ]);
  return { issueId, created: true };
}

/**
 * Adds a later report to an existing issue as an upvote. Idempotent per report:
 * the second call for the same report changes nothing.
 */
export async function addReportToIssue(
  tx: MunicipalityTx,
  input: { issueId: string; reportId: string; data?: Record<string, unknown> },
): Promise<{ added: boolean }> {
  const inserted = await tx
    .insert(issueReport)
    .values({ reportId: input.reportId, issueId: input.issueId, original: false })
    .onConflictDoNothing()
    .returning({ reportId: issueReport.reportId });
  if (inserted.length === 0) return { added: false };

  await tx
    .update(issue)
    .set({
      upvoteCount: sql`${issue.upvoteCount} + 1`,
      version: sql`${issue.version} + 1`,
      updatedAt: sql`now()`,
    })
    .where(eq(issue.id, input.issueId));
  await recordIssueChange(tx, input.issueId, [
    {
      type: 'upvoted',
      actorType: 'resident',
      data: { ...input.data, reportId: input.reportId },
    },
  ]);
  return { added: true };
}

/**
 * A resident supports (+1) an open issue from the app. One support per supporter and
 * issue: the supporter's earlier `upvoted` entry is looked up under a lock on the pair,
 * so two taps at once still count once. `supporter` is an opaque key the API derives
 * from the device and the issue: the device itself never reaches a municipality.
 */
export async function addSupportToIssue(
  tx: MunicipalityTx,
  input: { issueId: string; supporter: string; alreadyCounted?: boolean },
): Promise<{ result: 'added' | 'already' | 'closed' | 'missing'; upvoteCount: number }> {
  await tx.execute(
    sql`select pg_advisory_xact_lock(hashtext(${input.issueId}), hashtext(${input.supporter}))`,
  );
  const [current] = await tx
    .select({ status: issue.status, upvoteCount: issue.upvoteCount })
    .from(issue)
    .where(eq(issue.id, input.issueId))
    .for('update');
  if (!current) return { result: 'missing', upvoteCount: 0 };
  if (!isOpen(current.status)) return { result: 'closed', upvoteCount: current.upvoteCount };
  if (input.alreadyCounted) return { result: 'already', upvoteCount: current.upvoteCount };

  const [earlier] = await tx
    .select({ id: issueEvent.id })
    .from(issueEvent)
    .where(
      and(
        eq(issueEvent.issueId, input.issueId),
        eq(issueEvent.type, 'upvoted'),
        sql`${issueEvent.data}->>'supporter' = ${input.supporter}`,
      ),
    )
    .limit(1);
  if (earlier) return { result: 'already', upvoteCount: current.upvoteCount };

  await tx
    .update(issue)
    .set({
      upvoteCount: sql`${issue.upvoteCount} + 1`,
      version: sql`${issue.version} + 1`,
      updatedAt: sql`now()`,
    })
    .where(eq(issue.id, input.issueId));
  await recordIssueChange(tx, input.issueId, [
    { type: 'upvoted', actorType: 'resident', data: { supporter: input.supporter } },
  ]);
  return { result: 'added', upvoteCount: current.upvoteCount + 1 };
}

/**
 * The nearest open issue of the same category within the duplicate radius, reported
 * in the duplicate window. Uses the partial GIST index on open issues.
 */
export async function findDuplicateCandidate(
  db: MunicipalityExecutor,
  input: { category: IssueCategory; location: { lat: number; lng: number }; now?: Date },
): Promise<string | null> {
  const point = geoPoint(input.location);
  const since = new Date((input.now ?? new Date()).getTime() - DUPLICATE_WINDOW_DAYS * DAY_MS);
  const [row] = await db
    .select({ id: issue.id })
    .from(issue)
    .where(
      and(
        inArray(issue.status, ['reported', 'acknowledged', 'in_progress']),
        eq(issue.category, input.category),
        gte(issue.reportedAt, since),
        sql`ST_DWithin(${issue.location}, ${point}, ${DUPLICATE_RADIUS_METERS})`,
      ),
    )
    .orderBy(sql`${issue.location} <-> ${point}`)
    .limit(1);
  return row?.id ?? null;
}

/**
 * The open issues closest to a point, whatever their category, with what the AI needs to
 * compare a new report with each: nearest first, within the duplicate radius and window.
 */
export async function findNearbyOpenIssues(
  db: MunicipalityExecutor,
  input: { location: { lat: number; lng: number }; limit: number; now?: Date },
): Promise<
  {
    issueId: string;
    category: IssueCategory;
    title: LocalizedText;
    photoPaths: string[];
    distanceMeters: number;
    ageHours: number;
  }[]
> {
  const point = geoPoint(input.location);
  const now = input.now ?? new Date();
  const since = new Date(now.getTime() - DUPLICATE_WINDOW_DAYS * DAY_MS);
  const rows = await db
    .select({
      id: issue.id,
      category: issue.category,
      titleEn: issue.titleEn,
      titleAr: issue.titleAr,
      titleFr: issue.titleFr,
      titleI18n: issue.titleI18n,
      reportedAt: issue.reportedAt,
      distance: sql<number>`ST_Distance(${issue.location}, ${point})`.mapWith(Number),
    })
    .from(issue)
    .where(
      and(
        inArray(issue.status, ['reported', 'acknowledged', 'in_progress']),
        gte(issue.reportedAt, since),
        sql`ST_DWithin(${issue.location}, ${point}, ${DUPLICATE_RADIUS_METERS})`,
      ),
    )
    .orderBy(sql`${issue.location} <-> ${point}`)
    .limit(input.limit);
  if (rows.length === 0) return [];

  const photos = await db
    .select({ issueId: issueMedia.issueId, path: issueMedia.path })
    .from(issueMedia)
    .where(
      and(
        inArray(
          issueMedia.issueId,
          rows.map((row) => row.id),
        ),
        eq(issueMedia.kind, 'report'),
      ),
    )
    .orderBy(issueMedia.createdAt, issueMedia.id);
  return rows.map((row) => ({
    issueId: row.id,
    category: row.category,
    title: localizedFrom(row, 'title'),
    photoPaths: photos.filter((photo) => photo.issueId === row.id).map((photo) => photo.path),
    distanceMeters: Math.round(row.distance * 10) / 10,
    ageHours: Math.max(0, Math.round((now.getTime() - row.reportedAt.getTime()) / 360_000) / 10),
  }));
}

/**
 * Serialises duplicate detection for one category, so two reports of the same pothole
 * arriving together cannot both create an issue. Released when the transaction ends.
 */
export async function lockCategory(tx: MunicipalityTx, category: IssueCategory): Promise<void> {
  await tx.execute(sql`select pg_advisory_xact_lock(hashtext(${`issue-category:${category}`}))`);
}
