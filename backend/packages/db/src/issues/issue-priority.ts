import { ISSUE_STATUSES, isOpen, issuePriority } from '@nit/shared';
import { and, asc, eq, gt, inArray } from 'drizzle-orm';
import type { MunicipalityDb } from '../client.js';
import { issue } from '../municipality/schema.js';

type Executor = MunicipalityDb | Parameters<Parameters<MunicipalityDb['transaction']>[0]>[0];

const OPEN_STATUSES = ISSUE_STATUSES.filter(isOpen);

const priorityInputs = {
  id: issue.id,
  severity: issue.severity,
  hazards: issue.hazards,
  upvoteCount: issue.upvoteCount,
  reportedAt: issue.reportedAt,
  resolvedAt: issue.resolvedAt,
  priorityScore: issue.priorityScore,
};

/**
 * PRIORITY, STORED
 *
 * The score is kept on the issue (`priority_score`) so the staff list can sort by it
 * with an index. It is derived, not edited: it does not bump `version`, and nothing
 * outside this file writes it.
 *
 * - `refreshIssuePriority` runs inside every issue change (`recordIssueChange`), so a
 *   new upvote or a corrected severity moves the issue at once.
 * - `refreshOpenPriorities` runs hourly in the worker, because waiting also counts and
 *   nothing else happens to an issue that only waits.
 */
export async function refreshIssuePriority(
  db: Executor,
  issueId: string,
  now: Date = new Date(),
): Promise<number | null> {
  const [row] = await db.select(priorityInputs).from(issue).where(eq(issue.id, issueId)).limit(1);
  if (!row) return null;
  const { score } = issuePriority(row, now);
  if (score !== row.priorityScore) {
    await db.update(issue).set({ priorityScore: score }).where(eq(issue.id, issueId));
  }
  return score;
}

export const PRIORITY_REFRESH_BATCH = 500;

/** Recomputes the score of every open issue. Returns how many scores changed. */
export async function refreshOpenPriorities(
  db: MunicipalityDb,
  now: Date = new Date(),
): Promise<number> {
  let changed = 0;
  let after = '';
  for (;;) {
    const rows = await db
      .select(priorityInputs)
      .from(issue)
      .where(and(inArray(issue.status, OPEN_STATUSES), gt(issue.id, after)))
      .orderBy(asc(issue.id))
      .limit(PRIORITY_REFRESH_BATCH);
    for (const row of rows) {
      const { score } = issuePriority(row, now);
      if (score === row.priorityScore) continue;
      await db.update(issue).set({ priorityScore: score }).where(eq(issue.id, row.id));
      changed += 1;
    }
    if (rows.length < PRIORITY_REFRESH_BATCH) return changed;
    after = rows.at(-1)?.id ?? after;
  }
}
