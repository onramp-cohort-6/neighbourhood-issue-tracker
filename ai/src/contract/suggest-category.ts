import { CORE_LOCALES, ISSUE_CATEGORIES } from '@nit/shared';
import { z } from 'zod';

/**
 * POST /suggest-category: which category is the resident describing, from the text
 * alone, while the report form is still open?
 *
 * In the backend's contract as an optional endpoint; the request here must accept
 * whatever `suggestCategoryRequestSchema` of `@nit/shared` lets through. The endpoint
 * is off unless FEATURE_SUGGEST_CATEGORY is set.
 *
 * A SUGGESTION ONLY. It may preselect a field of the form that the resident can
 * change. The category an issue is filed under still comes from /analyze-report,
 * which sees the photos.
 */
export const suggestCategoryRequestSchema = z.object({
  /** What the resident has typed so far. */
  description: z.string().trim().min(1).max(2000),
  /** The app's language. The text may be in another one, or in several. */
  locale: z.enum(CORE_LOCALES),
});
export type SuggestCategoryRequest = z.infer<typeof suggestCategoryRequestSchema>;

export const suggestCategoryResponseSchema = z.object({
  /** Null: the text does not say enough to suggest one. The form then suggests nothing. */
  category: z.enum(ISSUE_CATEGORIES).nullable(),
  confidence: z.number().min(0).max(1),
});
export type SuggestCategoryResponse = z.infer<typeof suggestCategoryResponseSchema>;
