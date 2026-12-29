import { and, asc, eq } from 'drizzle-orm';
import type { MainDb, MunicipalityDb } from '../client.js';
import { issueFollower, issueIndex, report } from '../main/schema.js';
import { issue, issueEvent, issueMedia, issueReport, outbox } from '../municipality/schema.js';
import { recordAudit } from '../audit/audit-writes.js';
import { recordIssueChange } from './issue-writes.js';

export interface TransferInput {
  mainDb: MainDb;
  sourceDb: MunicipalityDb;
  targetDb: MunicipalityDb;
  sourceMunicipalityId: string;
  targetMunicipalityId: string;
  issueId: string;
  /** The version the caller last read; a different one means someone changed the issue. */
  version: number;
  actorId: string;
  note?: string;
}

export type TransferResult =
  | { result: 'transferred'; refCode: string }
  | { result: 'not_found' }
  | { result: 'version_conflict'; currentVersion: number }
  | { result: 'closed' };

/**
 * MOVES AN ISSUE FROM ONE MUNICIPALITY DATABASE TO ANOTHER
 *
 * The issue keeps its ID, reference code, photos, reports and history. In the other
 * municipality it starts unrouted (no field role, no assignee): those belong to the
 * municipality it left.
 *
 * Three databases and no shared transaction, so the steps are ordered so that a crash
 * between any two never loses the issue, and running the transfer again finishes it:
 *
 *   1. source: lock the issue (held to the end, so nobody changes it meanwhile)
 *   2. target: copy the issue, its photos, reports and history; outbox row  [commit]
 *   3. main:   reports follow the issue; the source's index row goes        [commit]
 *   4. source: delete the issue and its pending outbox rows                 [commit]
 *
 * - Crash after 2: the issue is in both. The source still shows it; transferring again
 *   skips the copy (same ID) and goes on.
 * - Crash after 3: as above; the index sweep cannot bring the source row back wrongly,
 *   because the source issue is still there and still the one staff see.
 * - The pending outbox rows go in step 4: one left behind would put the issue back in
 *   the index under the municipality it left.
 */
export async function transferIssue(input: TransferInput): Promise<TransferResult> {
  const { issueId } = input;
  return input.sourceDb.transaction(async (source) => {
    const [row] = await source.select().from(issue).where(eq(issue.id, issueId)).for('update');
    if (!row) return { result: 'not_found' };
    if (row.version !== input.version) {
      return { result: 'version_conflict', currentVersion: row.version };
    }
    if (!['reported', 'acknowledged', 'in_progress'].includes(row.status)) {
      return { result: 'closed' };
    }

    const [media, reports, events] = await Promise.all([
      source.select().from(issueMedia).where(eq(issueMedia.issueId, issueId)),
      source.select().from(issueReport).where(eq(issueReport.issueId, issueId)),
      source
        .select()
        .from(issueEvent)
        .where(eq(issueEvent.issueId, issueId))
        .orderBy(asc(issueEvent.id)),
    ]);

    await input.targetDb.transaction(async (target) => {
      const copied = await target
        .insert(issue)
        .values({
          ...row,
          status: 'reported',
          fieldRoleId: null,
          assigneeId: null,
          version: row.version + 1,
          updatedAt: new Date(),
        })
        .onConflictDoNothing({ target: issue.id })
        .returning({ id: issue.id });
      // Already copied by an earlier attempt that did not finish.
      if (copied.length === 0) return;

      if (media.length > 0) await target.insert(issueMedia).values(media);
      if (reports.length > 0) await target.insert(issueReport).values(reports);
      if (events.length > 0) {
        // History keeps its order and dates; the IDs are the target's own.
        await target.insert(issueEvent).values(events.map(({ id: _id, ...event }) => event));
      }
      await recordIssueChange(target, issueId, [
        {
          type: 'status_changed',
          actorType: 'staff',
          actorId: input.actorId,
          fromStatus: row.status,
          toStatus: 'reported',
          note: input.note,
          auditAction: 'issue.transferred_in',
          data: {
            reason: 'TRANSFERRED',
            fromMunicipalityId: input.sourceMunicipalityId,
            toMunicipalityId: input.targetMunicipalityId,
          },
        },
      ]);
    });

    await input.mainDb.transaction(async (main) => {
      // Followers go along; the other municipality numbers its changes from the start.
      await main
        .update(issueFollower)
        .set({ municipalityId: input.targetMunicipalityId, notifiedChange: 0 })
        .where(eq(issueFollower.issueId, issueId));
      await main
        .update(report)
        .set({ municipalityId: input.targetMunicipalityId })
        .where(
          and(eq(report.municipalityId, input.sourceMunicipalityId), eq(report.issueId, issueId)),
        );
      await main
        .delete(issueIndex)
        .where(
          and(
            eq(issueIndex.municipalityId, input.sourceMunicipalityId),
            eq(issueIndex.issueId, issueId),
          ),
        );
    });

    await source.delete(outbox).where(eq(outbox.aggregateId, issueId));
    await source.delete(issue).where(eq(issue.id, issueId));
    // The history left with the issue; this entry is what the source keeps of it.
    await recordAudit(source, [
      {
        action: 'issue.transferred_out',
        actorId: input.actorId,
        targetId: issueId,
        data: {
          refCode: row.refCode,
          fromMunicipalityId: input.sourceMunicipalityId,
          toMunicipalityId: input.targetMunicipalityId,
        },
      },
    ]);
    return { result: 'transferred', refCode: row.refCode };
  });
}
