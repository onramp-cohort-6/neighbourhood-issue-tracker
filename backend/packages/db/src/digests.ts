import type { Digest, DigestFigures, DigestIssue, LocalizedText } from '@nit/shared';
import { and, desc, eq, gte, inArray, isNull, or, sql } from 'drizzle-orm';
import type { MainDb, MunicipalityDb } from './client.js';
import { localizedFrom, localizedSet } from './localized.js';
import { account } from './main/schema.js';
import { digest, issue } from './municipality/schema.js';

/** Every open issue, and every issue reported or resolved since the day before `since`. */
export async function digestIssues(db: MunicipalityDb, since: string): Promise<DigestIssue[]> {
  const rows = await db
    .select()
    .from(issue)
    .where(
      or(
        inArray(issue.status, ['reported', 'acknowledged', 'in_progress']),
        // A day more than asked: the days of a digest start earlier than those of UTC.
        gte(issue.reportedAt, sql`${since}::date - 1`),
        gte(issue.resolvedAt, sql`${since}::date - 1`),
      ),
    );
  return rows.map((row) => ({
    refCode: row.refCode,
    category: row.category,
    severity: row.severity,
    status: row.status,
    reportedAt: row.reportedAt,
    resolvedAt: row.resolvedAt,
    title: localizedFrom(row, 'title') as DigestIssue['title'],
  }));
}

/**
 * Stores the digest of a week, over the one already there. `written` lists the languages
 * of the summary that the AI wrote. Returns whether the managers still have to be emailed.
 */
export async function saveDigest(
  db: MunicipalityDb,
  week: { figures: DigestFigures; summary: LocalizedText; written: string[] },
): Promise<{ toEmail: boolean }> {
  const values = { figures: week.figures, ...localizedSet('summary', week.summary, week.written) };
  const [row] = await db
    .insert(digest)
    .values({ weekStart: week.figures.period.from, ...values })
    .onConflictDoUpdate({ target: digest.weekStart, set: values })
    .returning({ emailedAt: digest.emailedAt });
  return { toEmail: row?.emailedAt === null };
}

/** False when another run of the same week got there first. */
export async function markDigestEmailed(db: MunicipalityDb, weekStart: string): Promise<boolean> {
  const rows = await db
    .update(digest)
    .set({ emailedAt: new Date() })
    .where(and(eq(digest.weekStart, weekStart), isNull(digest.emailedAt)))
    .returning({ weekStart: digest.weekStart });
  return rows.length > 0;
}

export async function listDigests(db: MunicipalityDb, limit: number): Promise<Digest[]> {
  const rows = await db.select().from(digest).orderBy(desc(digest.weekStart)).limit(limit);
  return rows.map((row) => ({
    weekStart: row.weekStart,
    figures: row.figures,
    summary: localizedFrom(row, 'summary') as Digest['summary'],
    createdAt: row.createdAt.toISOString(),
  }));
}

/** The addresses of a municipality's active managers: who the digest is emailed to. */
export async function managerEmails(db: MainDb, municipalityId: string): Promise<string[]> {
  const rows = await db
    .select({ email: account.email })
    .from(account)
    .where(
      and(
        eq(account.municipalityId, municipalityId),
        eq(account.role, 'municipality_manager'),
        eq(account.status, 'active'),
      ),
    );
  return rows.map((row) => row.email);
}
