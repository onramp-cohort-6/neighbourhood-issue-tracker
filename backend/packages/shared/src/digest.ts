import { z } from 'zod';
import { summarizeDigestRequestSchema, type SummarizeDigestResponse } from './ai-contract.js';
import { ISSUE_CATEGORIES, ISSUE_SEVERITIES, type IssueCategory } from './issue.js';
import { isOpen, type IssueStatus } from './issue-status.js';
import { localizedTextSchema } from './locale.js';
import { DAY_MS } from './time.js';

/**
 * THE WEEKLY DIGEST: a municipality's last seven days in figures, with a few sentences
 * about them. The figures are exactly what `/summarize-digest` of the AI contract takes
 * (minus the municipality), plus three the dashboard shows.
 */
export const DIGEST_TIME_ZONE = 'Asia/Beirut';
/** An open issue is "overdue" from this age. No municipality has its own limit yet. */
export const DIGEST_OVERDUE_DAYS = 14;
/** An area is a hotspot of the week from this many new reports; the busiest few are named. */
export const DIGEST_HOTSPOT_MIN_REPORTS = 2;
export const DIGEST_HOTSPOTS_MAX = 5;

const count = z.number().int().min(0);

export const digestFiguresSchema = summarizeDigestRequestSchema
  .omit({ municipalityId: true })
  .extend({
    urgentOpen: count.describe('Open issues of severity high or critical.'),
    topCategories: z.array(z.enum(ISSUE_CATEGORIES)).max(3).describe('Most reported first.'),
    oldestOpen: z
      .object({ refCode: z.string(), title: localizedTextSchema, daysOpen: count })
      .nullable(),
  });
export type DigestFigures = z.infer<typeof digestFiguresSchema>;

export const digestHighlightSchema = z.object({
  text: localizedTextSchema,
  refCodes: z
    .array(z.string())
    .describe('The overdue issues the sentence is about, from `figures.overdueIssues`.'),
});
export type DigestHighlight = z.infer<typeof digestHighlightSchema>;

export const digestSchema = z.object({
  weekStart: z.iso.date().describe('First of the seven days, in Asia/Beirut.'),
  figures: digestFiguresSchema,
  headline: localizedTextSchema
    .nullable()
    .describe('One line for the week, written by the AI. Null when the AI wrote nothing.'),
  summary: localizedTextSchema,
  highlights: z
    .array(digestHighlightSchema)
    .describe('Up to five things worth a look, written by the AI. Empty when it wrote nothing.'),
  createdAt: z.iso.datetime(),
});
export type Digest = z.infer<typeof digestSchema>;
export const digestListQuerySchema = z
  .object({ limit: z.coerce.number().int().min(1).max(52).default(8) })
  .strict();
export type DigestListQuery = z.infer<typeof digestListQuerySchema>;
export const digestListSchema = z.object({ items: z.array(digestSchema) });
export type DigestList = z.infer<typeof digestListSchema>;

/** What the figures need to know of an issue. */
export interface DigestIssue {
  refCode: string;
  category: IssueCategory;
  severity: (typeof ISSUE_SEVERITIES)[number];
  status: IssueStatus;
  title: z.infer<typeof localizedTextSchema>;
  reportedAt: Date;
  resolvedAt: Date | null;
  /** The smallest area of the municipality that covers the issue, if any, in one language. */
  area?: { id: string; name: string } | null;
}

const dayFormat = new Intl.DateTimeFormat('en-CA', { timeZone: DIGEST_TIME_ZONE });
/** The calendar day of an instant where the municipalities are, as `2026-12-28`. */
const dayOf = (instant: Date) => dayFormat.format(instant);
const addDays = (day: string, days: number) =>
  new Date(Date.parse(day) + days * DAY_MS).toISOString().slice(0, 10);
const daysBetween = (from: string, to: string) => (Date.parse(to) - Date.parse(from)) / DAY_MS;

/**
 * The highlights of the AI as the backend keeps them: a highlight may only point at an
 * issue that was in the figures it was sent, so any other code is dropped.
 */
export function digestHighlights(
  written: SummarizeDigestResponse['highlights'],
  figures: Pick<DigestFigures, 'overdueIssues'>,
): DigestHighlight[] {
  const sent = new Set(figures.overdueIssues.map((issue) => issue.refCode));
  return written.map(({ text, refCodes }) => ({
    text,
    refCodes: refCodes.filter((code) => sent.has(code)),
  }));
}

/** The seven full days before `now`: a run on Monday covers Monday to Sunday. */
export function digestPeriod(now: Date): { from: string; to: string } {
  const to = addDays(dayOf(now), -1);
  return { from: addDays(to, -6), to };
}

/**
 * The figures of one period. `issues` must hold every open issue and every issue reported
 * or resolved in the fourteen days up to `period.to`; others change nothing. "Open" is the
 * status at the time of the run, which is the morning after the period.
 */
export function digestFigures(
  issues: readonly DigestIssue[],
  period: { from: string; to: string },
): DigestFigures {
  const within = (instant: Date | null, days = period) =>
    instant !== null && dayOf(instant) >= days.from && dayOf(instant) <= days.to;
  const resolvedIn = (issue: DigestIssue, days = period) =>
    issue.status === 'resolved' && within(issue.resolvedAt, days);
  // A rejected report was no issue, and a duplicate is counted once: as the issue it was
  // merged into. The dashboard's resolution rate leaves out the same two.
  const counted = (issue: DigestIssue) =>
    issue.status !== 'rejected' && issue.status !== 'duplicate';
  const counts = (of: readonly DigestIssue[], days = period) => ({
    reported: of.filter((issue) => counted(issue) && within(issue.reportedAt, days)).length,
    resolved: of.filter((issue) => resolvedIn(issue, days)).length,
  });
  const weekBefore = { from: addDays(period.from, -7), to: addDays(period.from, -1) };
  const before = counts(issues, weekBefore);

  const open = issues
    .filter((issue) => isOpen(issue.status) && dayOf(issue.reportedAt) <= period.to)
    .map((issue) => ({ ...issue, daysOpen: daysBetween(dayOf(issue.reportedAt), period.to) }))
    // Most urgent first, then the one waiting longest.
    .sort(
      (a, b) =>
        ISSUE_SEVERITIES.indexOf(b.severity) - ISSUE_SEVERITIES.indexOf(a.severity) ||
        b.daysOpen - a.daysOpen,
    );
  const overdue = open.filter((issue) => issue.daysOpen >= DIGEST_OVERDUE_DAYS);
  const oldest = open.reduce<(typeof open)[number] | null>(
    (found, issue) => (found && found.daysOpen >= issue.daysOpen ? found : issue),
    null,
  );

  const hours = issues
    .filter((issue) => resolvedIn(issue))
    .map((issue) => ((issue.resolvedAt as Date).getTime() - issue.reportedAt.getTime()) / 3600_000)
    .sort((a, b) => a - b);
  const middle = hours.length / 2;
  const median =
    hours.length === 0
      ? null
      : hours.length % 2
        ? hours[Math.floor(middle)]!
        : (hours[middle - 1]! + hours[middle]!) / 2;

  const byCategory = ISSUE_CATEGORIES.map((category) => ({
    category,
    ...counts(issues.filter((issue) => issue.category === category)),
  }))
    .filter((row) => row.reported + row.resolved > 0)
    .sort((a, b) => b.reported - a.reported || a.category.localeCompare(b.category));

  // By ID: two areas may carry the same name.
  const spots = new Map<string, { area: string; reported: number }>();
  for (const { area, ...issue } of issues) {
    if (!area || !counted(issue) || !within(issue.reportedAt)) continue;
    const spot = spots.get(area.id) ?? { area: area.name, reported: 0 };
    spots.set(area.id, { ...spot, reported: spot.reported + 1 });
  }
  const hotspots = [...spots.values()]
    .filter((spot) => spot.reported >= DIGEST_HOTSPOT_MIN_REPORTS)
    .sort((a, b) => b.reported - a.reported || a.area.localeCompare(b.area))
    .slice(0, DIGEST_HOTSPOTS_MAX);

  return {
    period,
    totals: { ...counts(issues), open: open.length, overdue: overdue.length },
    // Nothing the week before: nothing to compare with.
    previous: before.reported + before.resolved > 0 ? before : null,
    medianHoursToResolve: median === null ? null : Math.max(0, Math.round(median * 10) / 10),
    byCategory,
    // Named one by one: a caller may pass whole rows, and nothing else belongs in a digest.
    overdueIssues: overdue.slice(0, 20).map(({ refCode, category, severity, title, daysOpen }) => ({
      refCode,
      category,
      severity,
      title,
      daysOpen,
    })),
    hotspots,
    urgentOpen: open.filter((issue) => issue.severity === 'high' || issue.severity === 'critical')
      .length,
    topCategories: byCategory
      .filter((row) => row.reported > 0)
      .slice(0, 3)
      .map((row) => row.category),
    oldestOpen: oldest && {
      refCode: oldest.refCode,
      title: oldest.title,
      daysOpen: oldest.daysOpen,
    },
  };
}
