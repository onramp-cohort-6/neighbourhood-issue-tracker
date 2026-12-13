import { z } from 'zod';
import { ISSUE_CATEGORIES, ISSUE_SEVERITIES } from './issue.js';
import { localizedTextSchema } from './locale.js';

/**
 * THE AI SERVICE CONTRACT (HTTP)
 *
 * The AI runs as its own service, in any language. The worker calls it over HTTP with
 * JSON and checks every answer against these schemas: an answer that does not match
 * is treated as a failure, never trusted. Three endpoints, all POST, relative to
 * `CIVIC_AI_URL`:
 *
 *   /analyze-report      what is in this report?
 *   /match-field-role    which team should handle this issue?
 *   /translate           this text in these languages
 *
 * Every request carries `Authorization: Bearer <CIVIC_AI_TOKEN>` and
 * `X-Contract-Version`. Answer 200 with the response body, or any non-2xx status when
 * the work could not be done: the backend then carries on without the AI (the issue
 * is marked `needsReview`, the translation is retried later). Answer within
 * `CIVIC_AI_TIMEOUT_MS`. Full description: backend/docs/ai-contract.md.
 */
export const AI_CONTRACT_VERSION = '1';

export const AI_ENDPOINTS = {
  analyzeReport: '/analyze-report',
  matchFieldRole: '/match-field-role',
  translate: '/translate',
} as const;

const location = z.object({ lat: z.number(), lng: z.number() });

// ---- /analyze-report --------------------------------------------------------------

export const analyzeReportRequestSchema = z.object({
  reportId: z.string(),
  municipalityId: z.string(),
  description: z.string().nullable().describe('What the resident wrote, as written. May be empty.'),
  locale: z.string().describe('Language the resident used, e.g. `ar`.'),
  photoUrls: z
    .array(z.string())
    .min(1)
    .describe('Absolute links to the photos, valid for one hour. JPEG, PNG or WebP.'),
  location,
});
export type AnalyzeReportRequest = z.infer<typeof analyzeReportRequestSchema>;

export const analyzeReportResponseSchema = z.object({
  valid: z.boolean().describe('False when it is not a civic issue (spam, selfie, blank photo).'),
  category: z.enum(ISSUE_CATEGORIES),
  severity: z.enum(ISSUE_SEVERITIES),
  title: localizedTextSchema.describe('Short title, in every language you can write.'),
  description: localizedTextSchema
    .nullable()
    .describe("The resident's description, translated. Null when there was none."),
  confidence: z.number().min(0).max(1),
});
export type AnalyzeReportResponse = z.infer<typeof analyzeReportResponseSchema>;

// ---- /match-field-role ------------------------------------------------------------

export const matchFieldRoleRequestSchema = z.object({
  issue: z.object({
    category: z.enum(ISSUE_CATEGORIES),
    title: localizedTextSchema,
    description: localizedTextSchema.nullable(),
  }),
  roles: z
    .array(
      z.object({
        id: z.string(),
        name: localizedTextSchema,
        description: localizedTextSchema,
        categories: z.array(z.enum(ISSUE_CATEGORIES)),
      }),
    )
    .describe("The municipality's active teams."),
});
export type MatchFieldRoleRequest = z.infer<typeof matchFieldRoleRequestSchema>;

export const matchFieldRoleResponseSchema = z.object({
  fieldRoleId: z
    .string()
    .nullable()
    .describe('One of the `roles[].id` sent, or null when none fits.'),
});

// ---- /translate -------------------------------------------------------------------

export const translateRequestSchema = z.object({
  text: z.string(),
  from: z.string(),
  to: z.array(z.string()).min(1),
});
export type TranslateRequest = z.infer<typeof translateRequestSchema>;

export const translateResponseSchema = z.object({
  translations: z
    .record(z.string(), z.string())
    .describe('Language code to text. Leave out a language you could not translate.'),
});
