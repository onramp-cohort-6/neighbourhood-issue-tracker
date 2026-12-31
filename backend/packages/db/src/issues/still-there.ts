import {
  STILL_THERE_ASK_EVERY_DAYS,
  STILL_THERE_NO_TO_FLAG,
  daysFromNow,
  isOpen,
  type LocalizedText,
  type StillThereAnswer,
} from '@nit/shared';
import { and, eq, inArray, isNull, lt, or, sql } from 'drizzle-orm';
import type { MunicipalityDb } from '../client.js';
import { localizedFrom } from '../localized.js';
import { issue } from '../municipality/schema.js';
import {
  recordIssueChange,
  type MunicipalityExecutor,
  type MunicipalityTx,
} from './issue-writes.js';

const OPEN = ['reported', 'acknowledged', 'in_progress'] as const;

/** What the "still there?" answers of an issue are computed from. Null: no such issue. */
export async function stillThereRow(db: MunicipalityExecutor, issueId: string) {
  const [row] = await db
    .select({
      status: issue.status,
      reportedAt: issue.reportedAt,
      confirmedAt: issue.confirmedAt,
      stillThereYes: issue.stillThereYes,
      stillThereNo: issue.stillThereNo,
      stillThereAnswerAt: issue.stillThereAnswerAt,
    })
    .from(issue)
    .where(eq(issue.id, issueId));
  return row ?? null;
}

/**
 * Counts one resident's answer on an open issue. A "yes" also confirms the issue, so it
 * is not due for a check again for a while. Every STILL_THERE_NO_TO_FLAG-th "no" since
 * staff last moved the issue (the third, the sixth ...) marks it for review, with an entry
 * in its history: staff who looked and cleared the mark are asked again if residents go on.
 */
export async function answerStillThere(
  tx: MunicipalityTx,
  input: { issueId: string; answer: StillThereAnswer },
): Promise<'counted' | 'flagged' | 'closed' | 'missing'> {
  const [current] = await tx
    .select({ status: issue.status, no: issue.stillThereNo })
    .from(issue)
    .where(eq(issue.id, input.issueId))
    .for('update');
  if (!current) return 'missing';
  if (!isOpen(current.status)) return 'closed';

  const yes = input.answer === 'yes';
  const flag = !yes && (current.no + 1) % STILL_THERE_NO_TO_FLAG === 0;
  await tx
    .update(issue)
    .set({
      stillThereAnswerAt: sql`now()`,
      ...(yes
        ? { stillThereYes: sql`${issue.stillThereYes} + 1`, confirmedAt: sql`now()` }
        : { stillThereNo: sql`${issue.stillThereNo} + 1` }),
      ...(flag
        ? { needsReview: true, version: sql`${issue.version} + 1`, updatedAt: sql`now()` }
        : {}),
    })
    .where(eq(issue.id, input.issueId));
  if (!flag) return 'counted';
  await recordIssueChange(tx, input.issueId, [
    {
      type: 'note',
      actorType: 'system',
      data: { reason: 'RESIDENTS_SAY_GONE', no: current.no + 1 },
    },
  ]);
  return 'flagged';
}

/**
 * Of the given issues, those due for a check whose followers were not asked in the last
 * STILL_THERE_ASK_EVERY_DAYS days. They are marked as asked in the same statement, so two
 * runs never ask about one issue twice. The sweep is weekly and never starts at the same
 * instant: half a day is taken off, or an issue asked at 09:00:05 would be skipped at
 * 09:00:03 two weeks later and wait a third week.
 */
export async function claimIssuesToAsk(
  db: MunicipalityDb,
  issueIds: string[],
  afterDays: number,
): Promise<{ issueId: string; refCode: string; title: LocalizedText }[]> {
  if (issueIds.length === 0) return [];
  const rows = await db
    .update(issue)
    .set({ stillThereAskedAt: sql`now()` })
    .where(
      and(
        inArray(issue.id, issueIds),
        // Held back: residents have no page to answer on.
        eq(issue.heldBack, false),
        inArray(issue.status, [...OPEN]),
        lt(sql`greatest(${issue.reportedAt}, ${issue.confirmedAt})`, daysFromNow(-afterDays)),
        or(
          isNull(issue.stillThereAskedAt),
          lt(issue.stillThereAskedAt, daysFromNow(-(STILL_THERE_ASK_EVERY_DAYS - 0.5))),
        ),
      ),
    )
    .returning();
  return rows.map((row) => ({
    issueId: row.id,
    refCode: row.refCode,
    title: localizedFrom(row, 'title'),
  }));
}
