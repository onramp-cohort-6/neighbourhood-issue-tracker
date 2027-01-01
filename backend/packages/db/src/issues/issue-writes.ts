import {
  DUPLICATE_RADIUS_METERS,
  DUPLICATE_WINDOW_DAYS,
  EMBEDDING_DIMENSIONS,
  ISSUE_REPORT_PHOTOS_MAX,
  type ActorType,
  type AuditAction,
  type IssueCategory,
  type IssueEmbedding,
  type IssueEventType,
  type IssueSeverity,
  type IssueStatus,
  type LocalizedText,
  type PhotoContentType,
  DAY_MS,
  isNotifiedStatus,
  isOpen,
  type NotifiedStatus,
} from '@nit/shared';
import { and, eq, gte, inArray, ne, sql } from 'drizzle-orm';
import { recordAudit } from '../audit/audit-writes.js';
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
 * its outbox row, and an outbox row cannot exist without its change. A change made by
 * staff also gets its audit log entry there, so no staff action on an issue can go
 * unrecorded.
 *
 * Used by the API (staff actions) and the worker (new reports, upvotes).
 */
export type MunicipalityTx = Parameters<Parameters<MunicipalityDb['transaction']>[0]>[0];
export type MunicipalityExecutor = MunicipalityDb | MunicipalityTx;

export const ISSUE_CHANGED_TOPIC = 'issue.changed';
/** A status change the followers of the issue are emailed about. Payload: `StatusNotice`. */
export const STATUS_NOTICE_TOPIC = 'issue.status_notice';

export interface StatusNotice {
  issueId: string;
  status: NotifiedStatus;
  /** For `duplicate`: the issue that is kept, which the followers move to. */
  mergedInto?: string;
}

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
  /** Absent in a change written before the flag existed: not held. */
  heldBack?: boolean;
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
  /** The audit log code for a staff change, when the event type alone does not say it. */
  auditAction?: AuditAction;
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
      heldBack: issue.heldBack,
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

const AUDIT_ACTION_OF: Partial<Record<IssueEventType, AuditAction>> = {
  status_changed: 'issue.status_changed',
  assigned: 'issue.assigned',
  classified: 'issue.classified',
  edited: 'issue.edited',
  // Staff add supporters to an issue in one way only: by merging a duplicate into it.
  upvoted: 'issue.merged',
};

/** The audit log entries for the events staff made. The note stays in the history only. */
function auditEntriesOf(snapshot: IssueSnapshot, events: readonly NewIssueEvent[]) {
  return events.flatMap((event) => {
    const action = event.auditAction ?? AUDIT_ACTION_OF[event.type];
    if (event.actorType !== 'staff' || !event.actorId || !action) return [];
    return [
      {
        action,
        actorId: event.actorId,
        targetId: snapshot.id,
        data: {
          refCode: snapshot.refCode,
          ...(event.fromStatus ? { fromStatus: event.fromStatus } : {}),
          ...(event.toStatus ? { toStatus: event.toStatus } : {}),
          ...event.data,
        },
      },
    ];
  });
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
  const byStaff = events.filter((event) => event.actorType === 'staff');
  if (byStaff.length > 0) {
    await tx
      .update(issue)
      .set({
        // A person has seen it: it no longer waits for one before residents may.
        heldBack: false,
        // Staff moved the issue: what residents answered before says nothing about it now.
        ...(byStaff.some((event) => event.type === 'status_changed')
          ? { stillThereYes: 0, stillThereNo: 0 }
          : {}),
      })
      .where(eq(issue.id, issueId));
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
  // One more outbox row per status change residents can see: the worker turns each into
  // emails to the followers. In the outbox, so a crash cannot lose it.
  for (const { type, toStatus, data } of events) {
    if (type !== 'status_changed' || !isNotifiedStatus(toStatus)) continue;
    const keptId = toStatus === 'duplicate' ? data?.duplicateOf : undefined;
    const payload = {
      issueId,
      status: toStatus,
      ...(typeof keptId === 'string' ? { mergedInto: keptId } : {}),
    } satisfies StatusNotice;
    await tx.insert(outbox).values({ topic: STATUS_NOTICE_TOPIC, aggregateId: issueId, payload });
  }
  await recordAudit(tx, auditEntriesOf(snapshot, events));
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
  /** True: residents do not see it until a person has, or a later analysis clears it. */
  heldBack?: boolean;
  /** What the resident chose on the report form. */
  residentCategory?: IssueCategory | null;
  reportedAt: Date;
  photos: readonly { path: string; contentType: PhotoContentType; bytes: number }[];
  /** Hazard codes the AI saw. They raise the priority. */
  hazards?: readonly string[];
  /** The issue as a vector, for the duplicate check. One of another length is not stored. */
  embedding?: IssueEmbedding | null;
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
  const embedding = storableEmbedding(input.embedding);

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
    heldBack: input.heldBack ?? false,
    residentCategory: input.residentCategory ?? null,
    hazards: [...(input.hazards ?? [])],
    embedding: embedding ? [...embedding.vector] : null,
    embeddingModel: embedding?.model ?? null,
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

/** The vector if the column can hold it and cosine distance can be taken from it. */
export function storableEmbedding(
  embedding: IssueEmbedding | null | undefined,
): IssueEmbedding | null {
  if (!embedding || embedding.vector.length !== EMBEDDING_DIMENSIONS) return null;
  // A vector of zeros has no direction: its similarity to anything is undefined.
  return embedding.vector.some((value) => value !== 0) && embedding.vector.every(Number.isFinite)
    ? embedding
    : null;
}

/**
 * Adds a later report to an existing issue as an upvote. Idempotent per report:
 * the second call for the same report changes nothing.
 */
export async function addReportToIssue(
  tx: MunicipalityTx,
  input: {
    issueId: string;
    reportId: string;
    data?: Record<string, unknown>;
    /** The report's own photos: staff see them next to the first report's. */
    photos?: readonly { path: string; contentType: PhotoContentType; bytes: number }[];
  },
): Promise<{ added: boolean }> {
  const inserted = await tx
    .insert(issueReport)
    .values({ reportId: input.reportId, issueId: input.issueId, original: false })
    .onConflictDoNothing()
    .returning({ reportId: issueReport.reportId });
  if (inserted.length === 0) return { added: false };

  await addReportPhotos(tx, input.issueId, input.photos ?? []);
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
 * Keeps the photos of a later report with the issue, up to ISSUE_REPORT_PHOTOS_MAX in
 * all: a popular issue would otherwise collect hundreds of pictures of the same thing.
 */
async function addReportPhotos(
  tx: MunicipalityTx,
  issueId: string,
  photos: readonly { path: string; contentType: PhotoContentType; bytes: number }[],
): Promise<void> {
  if (photos.length === 0) return;
  const [kept] = await tx
    .select({ count: sql<number>`count(*)::int` })
    .from(issueMedia)
    .where(and(eq(issueMedia.issueId, issueId), eq(issueMedia.kind, 'report')));
  const room = ISSUE_REPORT_PHOTOS_MAX - (kept?.count ?? 0);
  if (room <= 0) return;
  await tx.insert(issueMedia).values(
    photos.slice(0, room).map((photo) => ({
      id: newId('media'),
      issueId,
      kind: 'report' as const,
      path: photo.path,
      contentType: photo.contentType,
      bytes: photo.bytes,
    })),
  );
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
  const { state, upvoteCount, supportId } = await lockSupport(tx, input);
  if (state !== 'open') return { result: state, upvoteCount };
  if (input.alreadyCounted || supportId !== null) return { result: 'already', upvoteCount };

  await changeUpvotes(tx, input.issueId, 1);
  await recordIssueChange(tx, input.issueId, [
    { type: 'upvoted', actorType: 'resident', data: { supporter: input.supporter } },
  ]);
  return { result: 'added', upvoteCount: upvoteCount + 1 };
}

/**
 * Takes a support back. Its `upvoted` entry is deleted, the one exception to an
 * append-only history: nothing about the resident is kept, and they can support again.
 * A support that has since moved to another issue by a merge stays counted there.
 */
export async function removeSupportFromIssue(
  tx: MunicipalityTx,
  input: { issueId: string; supporter: string },
): Promise<{ result: 'removed' | 'none' | 'closed' | 'missing'; upvoteCount: number }> {
  const { state, upvoteCount, supportId } = await lockSupport(tx, input);
  if (state !== 'open') return { result: state, upvoteCount };
  if (supportId === null) return { result: 'none', upvoteCount };

  await tx.delete(issueEvent).where(eq(issueEvent.id, supportId));
  await changeUpvotes(tx, input.issueId, -1);
  await recordIssueChange(tx, input.issueId, []);
  return { result: 'removed', upvoteCount: upvoteCount - 1 };
}

/** The issue and this supporter's earlier support, locked until the transaction ends. */
async function lockSupport(tx: MunicipalityTx, input: { issueId: string; supporter: string }) {
  await tx.execute(
    sql`select pg_advisory_xact_lock(hashtext(${input.issueId}), hashtext(${input.supporter}))`,
  );
  const [current] = await tx
    .select({ status: issue.status, upvoteCount: issue.upvoteCount })
    .from(issue)
    .where(eq(issue.id, input.issueId))
    .for('update');
  if (!current) return { state: 'missing' as const, upvoteCount: 0, supportId: null };
  const { status, upvoteCount } = current;
  if (!isOpen(status)) return { state: 'closed' as const, upvoteCount, supportId: null };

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
  return { state: 'open' as const, upvoteCount, supportId: earlier?.id ?? null };
}

async function changeUpvotes(tx: MunicipalityTx, issueId: string, by: 1 | -1): Promise<void> {
  await tx
    .update(issue)
    .set({
      upvoteCount: sql`${issue.upvoteCount} + ${by}`,
      version: sql`${issue.version} + 1`,
      updatedAt: sql`now()`,
    })
    .where(eq(issue.id, issueId));
}

/**
 * The nearest open issue of the same category within the duplicate radius, reported
 * in the duplicate window. Uses the partial GIST index on open issues.
 *
 * Never one that is held back: a good report added to it would be hidden with it.
 */
export async function findDuplicateCandidate(
  db: MunicipalityExecutor,
  input: {
    category: IssueCategory;
    location: { lat: number; lng: number };
    now?: Date;
    /** An issue that is not a candidate: the one being compared. */
    except?: string;
  },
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
        eq(issue.heldBack, false),
        sql`ST_DWithin(${issue.location}, ${point}, ${DUPLICATE_RADIUS_METERS})`,
        input.except ? ne(issue.id, input.except) : undefined,
      ),
    )
    .orderBy(sql`${issue.location} <-> ${point}`)
    .limit(1);
  return row?.id ?? null;
}

/**
 * The open issues around a point, whatever their category, with what the AI needs to
 * compare a new report with each, within the duplicate radius and window. Those of the
 * report's category come first, then the nearest: on a busy street, closer issues about
 * something else must not crowd out the one the report is most likely about.
 * Issues that are held back are left out, as in `findDuplicateCandidate`.
 *
 * `similarity` is the cosine similarity of the report's vector and the issue's, computed
 * by the database. Null when either has no vector or another model made the issue's.
 */
export async function findNearbyOpenIssues(
  db: MunicipalityExecutor,
  input: {
    category: IssueCategory;
    location: { lat: number; lng: number };
    limit: number;
    /** The report's vector, from its analysis. */
    embedding?: IssueEmbedding | null;
    now?: Date;
    /** An issue that is not a candidate: the one being compared. */
    except?: string;
  },
): Promise<
  {
    issueId: string;
    category: IssueCategory;
    title: LocalizedText;
    photoPaths: string[];
    distanceMeters: number;
    ageHours: number;
    similarity: number | null;
  }[]
> {
  const point = geoPoint(input.location);
  const now = input.now ?? new Date();
  const since = new Date(now.getTime() - DUPLICATE_WINDOW_DAYS * DAY_MS);
  const embedding = storableEmbedding(input.embedding);
  const rows = await db
    .select({
      id: issue.id,
      category: issue.category,
      // `<=>` is pgvector's cosine distance: 0 for the same direction, 2 for the opposite.
      similarity: embedding
        ? sql<
            number | null
          >`case when ${issue.embeddingModel} = ${embedding.model} then 1 - (${issue.embedding} <=> ${JSON.stringify(embedding.vector)}::vector) end`
        : sql<null>`null`,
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
        eq(issue.heldBack, false),
        sql`ST_DWithin(${issue.location}, ${point}, ${DUPLICATE_RADIUS_METERS})`,
        input.except ? ne(issue.id, input.except) : undefined,
      ),
    )
    .orderBy(sql`(${issue.category} = ${input.category}) desc`, sql`${issue.location} <-> ${point}`)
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
    similarity: similarityOf(row.similarity),
  }));
}

/** Inside -1 to 1 whatever rounding did, as the AI contract wants; null when there is none. */
function similarityOf(value: unknown): number | null {
  const similarity = value === null ? Number.NaN : Number(value);
  return Number.isFinite(similarity) ? Math.min(1, Math.max(-1, similarity)) : null;
}

/**
 * Serialises duplicate detection for one category, so two reports of the same pothole
 * arriving together cannot both create an issue. Released when the transaction ends.
 */
export async function lockCategory(tx: MunicipalityTx, category: IssueCategory): Promise<void> {
  await tx.execute(sql`select pg_advisory_xact_lock(hashtext(${`issue-category:${category}`}))`);
}
