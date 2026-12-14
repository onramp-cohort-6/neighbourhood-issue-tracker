import { and, asc, inArray, isNotNull, isNull, lt, sql } from 'drizzle-orm';
import type { MainDb, MunicipalityDb } from '../client.js';
import { ISSUE_CHANGED_TOPIC, type IssueSnapshot } from '../issues/issue-writes.js';
import { geoPoint } from '../keyset.js';
import { issueIndex } from '../main/schema.js';
import { issue, outbox } from '../municipality/schema.js';

/**
 * SYNC: MUNICIPALITY DATABASE -> MAIN DATABASE ISSUE INDEX
 *
 *   municipality DB                          main DB
 *   issue change + outbox row  --worker-->   issue_index (upsert, newest version wins)
 *   (one transaction)                        then outbox row marked published
 *
 * Safe under every failure:
 * - Crash before the index write: the outbox row is still pending; the next run
 *   copies it.
 * - Crash after the index write, before marking: the next run copies it again, and
 *   the version check makes the second copy a no-op.
 * - Two workers at once: `for update skip locked` gives each a different batch.
 * - Changes arriving out of order: an older version never overwrites a newer one.
 */
export interface SyncOptions {
  mainDb: MainDb;
  tenantDb: MunicipalityDb;
  municipalityId: string;
  /** Outbox rows per transaction. */
  batchSize?: number;
  /** Stop after this many batches, so one busy municipality cannot hog a worker. */
  maxBatches?: number;
}

export interface SyncResult {
  /** Outbox rows marked published. */
  published: number;
  /** Index rows written (several changes to one issue in a batch become one write). */
  upserted: number;
  /** True when rows were left for the next run because `maxBatches` was reached. */
  more: boolean;
}

/** Copies pending outbox rows of one municipality into the issue index. */
export async function syncIssueIndex(options: SyncOptions): Promise<SyncResult> {
  const batchSize = options.batchSize ?? 200;
  const maxBatches = options.maxBatches ?? 50;
  const result: SyncResult = { published: 0, upserted: 0, more: false };

  for (let batch = 0; batch < maxBatches; batch++) {
    const { published, upserted } = await options.tenantDb.transaction(async (tx) => {
      const rows = await tx
        .select({ id: outbox.id, topic: outbox.topic, payload: outbox.payload })
        .from(outbox)
        .where(isNull(outbox.publishedAt))
        .orderBy(asc(outbox.id))
        .limit(batchSize)
        .for('update', { skipLocked: true });
      if (rows.length === 0) return { published: 0, upserted: 0 };

      // Several changes to one issue in this batch: only the newest needs copying.
      const latest = new Map<string, IssueSnapshot>();
      for (const row of rows) {
        if (row.topic !== ISSUE_CHANGED_TOPIC) continue;
        const snapshot = row.payload as unknown as IssueSnapshot;
        const seen = latest.get(snapshot.id);
        if (!seen || seen.version < snapshot.version) latest.set(snapshot.id, snapshot);
      }

      await upsertIndex(options.mainDb, options.municipalityId, [...latest.values()]);
      await tx
        .update(outbox)
        .set({ publishedAt: sql`now()` })
        .where(
          inArray(
            outbox.id,
            rows.map((row) => row.id),
          ),
        );
      return { published: rows.length, upserted: latest.size };
    });

    result.published += published;
    result.upserted += upserted;
    if (published < batchSize) return result;
  }
  result.more = true;
  return result;
}

async function upsertIndex(
  mainDb: MainDb,
  municipalityId: string,
  snapshots: readonly IssueSnapshot[],
): Promise<void> {
  if (snapshots.length === 0) return;
  const excluded = (column: string) => sql.raw(`excluded.${column}`);
  await mainDb
    .insert(issueIndex)
    .values(
      snapshots.map((snapshot) => ({
        municipalityId,
        issueId: snapshot.id,
        refCode: snapshot.refCode,
        status: snapshot.status,
        category: snapshot.category,
        severity: snapshot.severity,
        titleEn: snapshot.title.en,
        titleAr: snapshot.title.ar,
        titleFr: snapshot.title.fr,
        titleI18n: snapshot.title.i18n,
        location: geoPoint(snapshot),
        upvoteCount: snapshot.upvoteCount,
        needsReview: snapshot.needsReview,
        reportedAt: new Date(snapshot.reportedAt),
        resolvedAt: snapshot.resolvedAt ? new Date(snapshot.resolvedAt) : null,
        updatedAt: new Date(snapshot.updatedAt),
        sourceVersion: snapshot.version,
      })),
    )
    .onConflictDoUpdate({
      target: [issueIndex.municipalityId, issueIndex.issueId],
      set: {
        refCode: excluded('ref_code'),
        status: excluded('status'),
        category: excluded('category'),
        severity: excluded('severity'),
        titleEn: excluded('title_en'),
        titleAr: excluded('title_ar'),
        titleFr: excluded('title_fr'),
        titleI18n: excluded('title_i18n'),
        location: excluded('location'),
        upvoteCount: excluded('upvote_count'),
        needsReview: excluded('needs_review'),
        reportedAt: excluded('reported_at'),
        resolvedAt: excluded('resolved_at'),
        updatedAt: excluded('updated_at'),
        sourceVersion: excluded('source_version'),
        syncedAt: sql`now()`,
      },
      setWhere: sql`${issueIndex.sourceVersion} < excluded.source_version`,
    });
}

/** Age in seconds of the oldest change not yet copied, or null when none is waiting. */
export async function pendingSyncLagSeconds(tenantDb: MunicipalityDb): Promise<number | null> {
  const [row] = await tenantDb
    .select({ oldest: sql<string | null>`min(${outbox.createdAt})` })
    .from(outbox)
    .where(isNull(outbox.publishedAt));
  if (!row?.oldest) return null;
  return Math.max(0, Math.round((Date.now() - new Date(row.oldest).getTime()) / 1000));
}

/**
 * Queues every issue of a municipality for copying again, e.g. after the index was
 * rebuilt or a municipality was restored from a backup. One statement: the worker then
 * copies the rows in batches as usual.
 */
export async function republishAllIssues(tenantDb: MunicipalityDb): Promise<number> {
  const result = await tenantDb.execute(sql`
    insert into ${outbox} (topic, aggregate_id, payload)
    select ${ISSUE_CHANGED_TOPIC}, i.id, jsonb_build_object(
      'id', i.id, 'refCode', i.ref_code, 'status', i.status, 'category', i.category,
      'severity', i.severity,
      'title', jsonb_build_object('en', i.title_en, 'ar', i.title_ar, 'fr', i.title_fr, 'i18n', i.title_i18n),
      'lat', ST_Y(i.location::geometry), 'lng', ST_X(i.location::geometry),
      'upvoteCount', i.upvote_count, 'needsReview', i.needs_review,
      'reportedAt', to_char(i.reported_at at time zone 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"'),
      'resolvedAt', to_char(i.resolved_at at time zone 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"'),
      'updatedAt', to_char(i.updated_at at time zone 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"'),
      'version', i.version
    )
    from ${issue} i
  `);
  return result.rowCount ?? 0;
}

/** Deletes outbox rows published before `before`. They have done their job. */
export async function deletePublishedOutbox(
  tenantDb: MunicipalityDb,
  before: Date,
): Promise<number> {
  const result = await tenantDb
    .delete(outbox)
    .where(and(isNotNull(outbox.publishedAt), lt(outbox.publishedAt, before)));
  return result.rowCount ?? 0;
}
