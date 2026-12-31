import { ISSUE_CATEGORIES } from '@nit/shared';
import { z } from 'zod';
import { localizedSchema } from './localized.js';

/**
 * POST /match-duplicate: is this new report about an issue that is already open?
 *
 * In the backend's contract as an optional endpoint; the request here must accept
 * whatever `matchDuplicateRequestSchema` of `@nit/shared` lets through. The endpoint is
 * off unless FEATURE_MATCH_DUPLICATE is set.
 *
 * The backend finds the candidates (open issues near the report, with its own
 * database) and sends what it knows about each. This service says which one, if
 * any, is the same physical issue. It never says "same" without having compared the
 * photos of the two.
 */
const photoUrls = z.array(z.string().min(1).max(2000)).min(1).max(3);

export const matchDuplicateRequestSchema = z.object({
  report: z.object({
    category: z.enum(ISSUE_CATEGORIES),
    // As long as the backend allows. The prompt shows the first 200 characters.
    title: localizedSchema(2000),
    /** What the analysis said the photos show. Helps the comparison; not required. */
    sceneDescription: z.string().trim().max(600).optional(),
    photoUrls,
  }),
  candidates: z
    .array(
      z.object({
        issueId: z.string().min(1).max(100),
        category: z.enum(ISSUE_CATEGORIES),
        title: localizedSchema(2000),
        photoUrls,
        /** From the new report's location to the issue's. */
        distanceMeters: z.number().min(0).max(100_000),
        /** Since the issue was created. */
        ageHours: z.number().min(0).max(1_000_000),
        /** Cosine similarity of the two embeddings, or null when one is missing. */
        similarity: z.number().min(-1).max(1).nullable(),
      }),
    )
    .max(20),
});
export type MatchDuplicateRequest = z.infer<typeof matchDuplicateRequestSchema>;
export type DuplicateCandidate = MatchDuplicateRequest['candidates'][number];

/**
 *   same       the new report shows the issue `issueId`. The only verdict that may
 *              lead to an automatic upvote, and only above a confidence the backend sets.
 *   unsure     `issueId` may be the same issue: worth showing to a person as a suggestion.
 *   different  none of the candidates is this issue. `issueId` is null.
 */
export const DUPLICATE_VERDICTS = ['same', 'different', 'unsure'] as const;
export type DuplicateVerdict = (typeof DUPLICATE_VERDICTS)[number];

export const matchDuplicateResponseSchema = z
  .object({
    verdict: z.enum(DUPLICATE_VERDICTS),
    /** One of the request's candidates, or null. An ID that was not sent is to be ignored. */
    issueId: z.string().min(1).max(100).nullable(),
    confidence: z.number().min(0).max(1),
  })
  .refine((answer) => (answer.verdict === 'different') === (answer.issueId === null), {
    message: 'an issue is named exactly when the verdict is not "different"',
  });
export type MatchDuplicateResponse = z.infer<typeof matchDuplicateResponseSchema>;
