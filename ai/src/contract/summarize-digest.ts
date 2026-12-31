import { ISSUE_CATEGORIES, ISSUE_SEVERITIES, REF_CODE_PATTERN } from '@nit/shared';
import { z } from 'zod';
import { localizedSchema } from './localized.js';

/**
 * POST /summarize-digest: the week of one municipality, in words
 *
 * In the backend's contract since its weekly digest calls it; the request here must
 * accept whatever `summarizeDigestRequestSchema` of `@nit/shared` lets through. The
 * endpoint is off unless FEATURE_SUMMARIZE_DIGEST is set.
 *
 * THE BACKEND OWNS EVERY FIGURE. It computes them in SQL and sends them; this
 * service only puts them into sentences, and refuses its own answer when the text
 * contains a number that was not sent. So nothing here is a place to "let the model
 * work out" a total or a percentage.
 */
const count = z.number().int().min(0).max(1_000_000);

export const summarizeDigestRequestSchema = z.object({
  municipalityId: z.string().min(1).max(100),
  /** Both days included. */
  period: z.object({ from: z.iso.date(), to: z.iso.date() }),
  totals: z.object({
    /** Issues created in the period. */
    reported: count,
    /** Issues resolved in the period, whenever they were created. */
    resolved: count,
    /** Issues not yet closed at the end of the period. */
    open: count,
    /** Open issues older than the municipality's own limit. */
    overdue: count,
  }),
  /** The same two figures for the period before. Null for a first digest. */
  previous: z.object({ reported: count, resolved: count }).nullable(),
  medianHoursToResolve: z.number().min(0).max(100_000).nullable(),
  byCategory: z
    .array(z.object({ category: z.enum(ISSUE_CATEGORIES), reported: count, resolved: count }))
    .max(ISSUE_CATEGORIES.length),
  /** The overdue issues worth naming, most urgent first. */
  overdueIssues: z
    .array(
      z.object({
        refCode: z.string().regex(REF_CODE_PATTERN),
        category: z.enum(ISSUE_CATEGORIES),
        severity: z.enum(ISSUE_SEVERITIES),
        // As long as the backend allows. Where a title is used it is cut short.
        title: localizedSchema(2000),
        daysOpen: count,
      }),
    )
    .max(20),
  /** Areas with the most reports in the period. */
  hotspots: z.array(z.object({ area: z.string().trim().min(1).max(120), reported: count })).max(10),
});
export type SummarizeDigestRequest = z.infer<typeof summarizeDigestRequestSchema>;

export const summarizeDigestResponseSchema = z.object({
  headline: localizedSchema(200),
  summary: localizedSchema(2000),
  highlights: z
    .array(
      z.object({
        text: localizedSchema(500),
        /** Only codes that were in the request's `overdueIssues`. */
        refCodes: z.array(z.string().regex(REF_CODE_PATTERN)).max(20),
      }),
    )
    .max(5),
});
export type SummarizeDigestResponse = z.infer<typeof summarizeDigestResponseSchema>;
