import { ISSUE_CATEGORIES } from '@nit/shared';
import { z } from 'zod';
import { localizedSchema } from './localized.js';

/**
 * POST /verify-resolution: do the photos taken after the work show the reported
 * problem fixed?
 *
 * In the backend's contract as an optional endpoint; the request here must accept
 * whatever `verifyResolutionRequestSchema` of `@nit/shared` lets through. The endpoint
 * is off unless FEATURE_VERIFY_RESOLUTION is set.
 *
 * ADVISORY ONLY. The answer is an opinion about photos, for a supervisor to read.
 * It carries no issue ID and no status, and nothing in this service can change an
 * issue: whether an issue is resolved stays a decision of the staff member who
 * resolves it and of the backend's own rules.
 */
const photoUrls = z.array(z.string().min(1).max(2000)).min(1).max(3);

export const verifyResolutionRequestSchema = z.object({
  category: z.enum(ISSUE_CATEGORIES),
  // As long as the backend allows. The prompt shows the first 200 characters.
  title: localizedSchema(2000),
  /** Photos from the residents' reports: the problem as it was. */
  beforePhotoUrls: photoUrls,
  /** Photos taken by the team as proof of the work. */
  afterPhotoUrls: photoUrls,
});
export type VerifyResolutionRequest = z.infer<typeof verifyResolutionRequestSchema>;

/**
 *   resolved         the same place, and the reported problem is gone
 *   partly_resolved  the same place; part of the problem is fixed and part remains
 *   not_resolved     the same place; the problem is there as before
 *   different_place  the photos taken after do not show the place of the report
 *   cannot_tell      the photos do not allow a verdict. Also the answer when no
 *                    model looked: it never means "probably fine".
 */
export const RESOLUTION_VERDICTS = [
  'resolved',
  'partly_resolved',
  'not_resolved',
  'different_place',
  'cannot_tell',
] as const;
export type ResolutionVerdict = (typeof RESOLUTION_VERDICTS)[number];

export const verifyResolutionResponseSchema = z.object({
  verdict: z.enum(RESOLUTION_VERDICTS),
  confidence: z.number().min(0).max(1),
});
export type VerifyResolutionResponse = z.infer<typeof verifyResolutionResponseSchema>;
