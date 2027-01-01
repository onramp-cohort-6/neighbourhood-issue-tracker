import {
  digestFiguresSchema,
  type Digest,
  type DigestFigures,
  type DigestHighlight,
  type DigestIssue,
  type LocalizedText,
} from '@nit/shared';
import { and, desc, eq, getTableColumns, gte, inArray, isNull, or, sql } from 'drizzle-orm';
import { areaIdAt, areaNames } from './areas.js';
import type { MainDb, MunicipalityDb } from './client.js';
import { localizedFrom, localizedSet } from './localized.js';
import { account } from './main/schema.js';
import { digest, issue } from './municipality/schema.js';

/** Every open issue, and every issue reported or resolved since the day before `since`. */
export async function digestIssues(db: MunicipalityDb, since: string): Promise<DigestIssue[]> {
  const rows = await db
    .select({ ...getTableColumns(issue), areaId: areaIdAt(issue.location) })
    .from(issue)
    .where(
      or(
        inArray(issue.status, ['reported', 'acknowledged', 'in_progress']),
        // A day more than asked: the days of a digest start earlier than those of UTC.
        gte(issue.reportedAt, sql`${since}::date - 1`),
        gte(issue.resolvedAt, sql`${since}::date - 1`),
      ),
    );
  const names = await areaNames(db);
  const area = (id: string | null) => {
    const name = id === null ? undefined : names.get(id);
    return id !== null && name !== undefined ? { id, name } : null;
  };
  return rows.map((row) => ({
    refCode: row.refCode,
    category: row.category,
    severity: row.severity,
    status: row.status,
    reportedAt: row.reportedAt,
    resolvedAt: row.resolvedAt,
    title: localizedFrom(row, 'title') as DigestIssue['title'],
    area: area(row.areaId),
  }));
}

type DigestRow = typeof digest.$inferSelect;

/** A week's digest as the worker needs it: the texts, who wrote them and who got them. */
export interface StoredDigest {
  weekStart: string;
  figures: DigestFigures;
  headline: LocalizedText | null;
  summary: LocalizedText;
  highlights: DigestHighlight[];
  /** The AI wrote the summary. False when it is the backend's own sentences. */
  byAi: boolean;
  /** Null until every manager was emailed. */
  emailedAt: Date | null;
  /** The accounts already sent this digest. */
  emailedTo: string[];
}

function headlineOf(row: DigestRow): LocalizedText | null {
  const headline = localizedFrom(row, 'headline');
  return Object.keys(headline).length > 0 ? headline : null;
}

function toStored(row: DigestRow): StoredDigest {
  return {
    weekStart: row.weekStart,
    figures: row.figures,
    headline: headlineOf(row),
    summary: localizedFrom(row, 'summary'),
    highlights: row.highlights,
    byAi: row.summaryMt.length > 0,
    emailedAt: row.emailedAt,
    emailedTo: row.emailedTo,
  };
}

export async function findDigest(
  db: MunicipalityDb,
  weekStart: string,
): Promise<StoredDigest | null> {
  const [row] = await db.select().from(digest).where(eq(digest.weekStart, weekStart));
  return row ? toStored(row) : null;
}

/**
 * Stores the digest of a week, over the one already there; who was emailed stays.
 * `written` lists the languages of the summary that the AI wrote: none means the summary
 * is the backend's own, and then there is no headline and there are no highlights.
 */
export async function saveDigest(
  db: MunicipalityDb,
  week: {
    figures: DigestFigures;
    summary: LocalizedText;
    written: string[];
    headline?: LocalizedText | null;
    highlights?: DigestHighlight[];
  },
): Promise<StoredDigest> {
  const headline = week.headline ?? {};
  const values = {
    figures: week.figures,
    ...localizedSet('summary', week.summary, week.written),
    ...localizedSet('headline', headline, Object.keys(headline)),
    highlights: week.highlights ?? [],
  };
  const [row] = await db
    .insert(digest)
    .values({ weekStart: week.figures.period.from, ...values })
    .onConflictDoUpdate({ target: digest.weekStart, set: values })
    .returning();
  return toStored(row as DigestRow);
}

/** Remembers that an account was sent the digest of a week. Once per account. */
export async function markDigestSentTo(
  db: MunicipalityDb,
  weekStart: string,
  accountId: string,
): Promise<void> {
  await db
    .update(digest)
    .set({ emailedTo: sql`array_append(${digest.emailedTo}, ${accountId})` })
    .where(and(eq(digest.weekStart, weekStart), sql`${accountId} <> all(${digest.emailedTo})`));
}

/** Every manager has it. False when another run of the same week said so first. */
export async function markDigestEmailed(db: MunicipalityDb, weekStart: string): Promise<boolean> {
  const rows = await db
    .update(digest)
    .set({ emailedAt: new Date() })
    .where(and(eq(digest.weekStart, weekStart), isNull(digest.emailedAt)))
    .returning({ weekStart: digest.weekStart });
  return rows.length > 0;
}

export async function listDigests(
  db: MunicipalityDb,
  limit: number,
  onUnreadable: (weekStart: string) => void = () => {},
): Promise<Digest[]> {
  const rows = await db.select().from(digest).orderBy(desc(digest.weekStart)).limit(limit);
  return rows.flatMap((row) => {
    // The figures are stored as JSON: a week written by an older version may hold more
    // than the contract names (it is cut down to it), or something else (it is left out).
    const figures = digestFiguresSchema.safeParse(row.figures);
    if (!figures.success) {
      onUnreadable(row.weekStart);
      return [];
    }
    return [
      {
        weekStart: row.weekStart,
        figures: figures.data,
        headline: headlineOf(row) as Digest['headline'],
        summary: localizedFrom(row, 'summary') as Digest['summary'],
        highlights: row.highlights,
        createdAt: row.createdAt.toISOString(),
      },
    ];
  });
}

/** A municipality's active managers: who the digest is emailed to. */
export async function activeManagers(
  db: MainDb,
  municipalityId: string,
): Promise<{ accountId: string; email: string }[]> {
  return db
    .select({ accountId: account.id, email: account.email })
    .from(account)
    .where(
      and(
        eq(account.municipalityId, municipalityId),
        eq(account.role, 'municipality_manager'),
        eq(account.status, 'active'),
      ),
    )
    .orderBy(account.id);
}
