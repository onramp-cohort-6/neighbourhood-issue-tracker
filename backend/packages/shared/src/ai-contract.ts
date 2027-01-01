import { z } from 'zod';
import { HAZARDS, type Hazard } from './hazards.js';
import { REF_CODE_PATTERN } from './ids.js';
import { ISSUE_CATEGORIES, ISSUE_SEVERITIES } from './issue.js';
import { CORE_LOCALES, localizedTextSchema } from './locale.js';
import { RESOLUTION_VERDICTS } from './resolution.js';

/**
 * THE AI SERVICE CONTRACT (HTTP)
 *
 * The AI runs as its own service, in any language. The worker calls it over HTTP with
 * JSON and checks every answer against these schemas: an answer that does not match
 * is treated as a failure, never trusted. All endpoints are POST, relative to
 * `CIVIC_AI_URL`.
 *
 * The three the pipeline cannot do without:
 *
 *   /analyze-report      what is in this report?
 *   /match-field-role    which team should handle this issue?
 *   /translate           this text in these languages
 *
 * Four more, each optional: a service that does not offer one answers 404, and the
 * backend then does without (see `AI_OPTIONAL_ENDPOINTS`).
 *
 *   /match-duplicate     is this new report an issue that is already open?
 *   /verify-resolution   do the photos of the fix show the problem fixed?
 *   /suggest-category    which category is the resident describing?
 *   /summarize-digest    a municipality's week, in words
 *
 * Every request carries `Authorization: Bearer <CIVIC_AI_TOKEN>` and
 * `X-Contract-Version`. Answer 200 with the response body, or any non-2xx status when
 * the work could not be done: the backend then carries on without the AI (the issue
 * is marked `needsReview`, the translation is retried later). Answer within
 * `CIVIC_AI_TIMEOUT_MS`. Full description: backend/docs/ai-contract.md.
 *
 * The version stays 1: everything added since the first version is optional, so a
 * service written against the first version still passes.
 */
export const AI_CONTRACT_VERSION = '1';

export const AI_ENDPOINTS = {
  analyzeReport: '/analyze-report',
  matchFieldRole: '/match-field-role',
  translate: '/translate',
} as const;

/** Endpoints a service may leave out. 404 means "not offered", and is not an error. */
export const AI_OPTIONAL_ENDPOINTS = {
  matchDuplicate: '/match-duplicate',
  verifyResolution: '/verify-resolution',
  suggestCategory: '/suggest-category',
  summarizeDigest: '/summarize-digest',
} as const;

const location = z.object({ lat: z.number(), lng: z.number() });

/** Signed photo links, valid for one hour. The service looks at three at most. */
const photoUrls = z.array(z.string().min(1).max(2000)).min(1).max(3);

/** An optional field that is malformed is dropped: it never costs the rest of the answer. */
const lenient = <S extends z.ZodType>(schema: S) => schema.optional().catch(undefined);

/**
 * The hazards this version knows, out of a list that also holds something else. A code
 * added on the other side first must not cost an issue the hazard that lifts its priority.
 */
function knownHazards(value: unknown): Hazard[] | undefined {
  if (!Array.isArray(value)) return undefined;
  const known = HAZARDS.filter((hazard) => value.includes(hazard));
  return known.length > 0 ? known : undefined;
}

/**
 * What produced an answer: the model and the version of the prompt, and how long the
 * service took. `model` and `promptVersion` are null when no model was asked: a rule
 * decided (one team lists the category, nothing was near enough, the photos could not
 * be used) or the service runs without a model.
 */
export const answerMetaSchema = z.object({
  model: z.string().min(1).max(200).nullable(),
  promptVersion: z.string().min(1).max(100).nullable(),
  latencyMs: z.number().int().min(0),
});
export type AnswerMeta = z.infer<typeof answerMetaSchema>;

/** Optional on every answer a model may have made. A malformed one is dropped. */
const answerMeta = () =>
  lenient(answerMetaSchema).describe(
    'What produced this answer: model and prompt version, both null when a rule decided without a model.',
  );

/**
 * What /analyze-report may answer on top of the required fields, each as it must be
 * when it is there.
 */
const analysisExtras = {
  hazards: z.array(z.enum(HAZARDS)),
  detectedLocale: z.enum(CORE_LOCALES),
  sceneDescription: z.string().trim().min(1).max(600),
  instructionsInInput: z.boolean(),
  embedding: z
    .object({
      model: z.string().min(1).max(200),
      dimensions: z.number().int().min(1).max(8192),
      vector: z.array(z.number()).min(1).max(8192),
    })
    .refine((embedding) => embedding.vector.length === embedding.dimensions, {
      message: 'the vector does not have the length it states',
    }),
  meta: answerMetaSchema,
};

/**
 * The same fields for the side that sends them: each may be left out, and one that is
 * malformed fails. The AI service checks its answer with this and then sends it without
 * any of them. The reader (below) is lenient field by field instead.
 */
export const analysisExtrasSchema = z.object(analysisExtras).partial();
export type AnalysisExtras = z.infer<typeof analysisExtrasSchema>;

/** The same fields as the worker reads them. Every one is optional. */
function optionalAnalysisFields() {
  return {
    hazards: analysisExtras.hazards
      .optional()
      .catch((ctx) => knownHazards(ctx?.value))
      .describe('What makes it dangerous, as codes.'),
    detectedLocale: lenient(analysisExtras.detectedLocale).describe(
      'The language the resident really wrote in, when it is not the `locale` sent.',
    ),
    sceneDescription: lenient(analysisExtras.sceneDescription).describe(
      'What the photos show, in one or two sentences. Sent back in /match-duplicate.',
    ),
    instructionsInInput: lenient(analysisExtras.instructionsInInput).describe(
      'True when the report tries to give the model orders. Staff then review it.',
    ),
    embedding: lenient(analysisExtras.embedding).describe(
      'The issue as a vector, for the duplicate search.',
    ),
    meta: answerMeta(),
  };
}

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
  ...optionalAnalysisFields(),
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
  meta: answerMeta(),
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
  meta: answerMeta(),
});

// ---- /match-duplicate (optional) --------------------------------------------------

/**
 * The backend finds the candidates (open issues near the report) and sends what it
 * knows about each; the service says which one, if any, is the same physical issue.
 */
export const matchDuplicateRequestSchema = z.object({
  report: z.object({
    category: z.enum(ISSUE_CATEGORIES),
    title: localizedTextSchema,
    sceneDescription: z.string().trim().max(600).optional(),
    photoUrls,
  }),
  candidates: z
    .array(
      z.object({
        issueId: z.string().min(1).max(100),
        category: z.enum(ISSUE_CATEGORIES),
        title: localizedTextSchema,
        photoUrls,
        distanceMeters: z.number().min(0).max(100_000),
        ageHours: z.number().min(0).max(1_000_000),
        similarity: z
          .number()
          .min(-1)
          .max(1)
          .nullable()
          .describe('Cosine similarity of the two embeddings. Null: the backend has none.'),
      }),
    )
    .max(20),
});
export type MatchDuplicateRequest = z.infer<typeof matchDuplicateRequestSchema>;

/**
 * - same: the report shows the issue `issueId`. The only verdict that may lead to an
 *   automatic +1, and only above the confidence the backend sets.
 * - unsure: `issueId` may be the same issue; worth showing staff as a suggestion.
 * - different: none of the candidates. `issueId` is null.
 */
export const DUPLICATE_VERDICTS = ['same', 'different', 'unsure'] as const;
export type DuplicateVerdict = (typeof DUPLICATE_VERDICTS)[number];

export const matchDuplicateResponseSchema = z
  .object({
    verdict: z.enum(DUPLICATE_VERDICTS),
    issueId: z.string().min(1).max(100).nullable().describe('One of the candidates sent.'),
    confidence: z.number().min(0).max(1),
    meta: answerMeta(),
  })
  .refine((answer) => (answer.verdict === 'different') === (answer.issueId === null), {
    message: 'an issue is named exactly when the verdict is not "different"',
  });
export type MatchDuplicateResponse = z.infer<typeof matchDuplicateResponseSchema>;

// ---- /verify-resolution (optional) ------------------------------------------------

/** An opinion for a manager to read. It never changes an issue. */
export const verifyResolutionRequestSchema = z.object({
  category: z.enum(ISSUE_CATEGORIES),
  title: localizedTextSchema,
  beforePhotoUrls: photoUrls.describe("From the residents' reports: the problem as it was."),
  afterPhotoUrls: photoUrls.describe('Taken by the team as proof of the work.'),
});
export type VerifyResolutionRequest = z.infer<typeof verifyResolutionRequestSchema>;

export const verifyResolutionResponseSchema = z.object({
  verdict: z.enum(RESOLUTION_VERDICTS),
  confidence: z.number().min(0).max(1),
  meta: answerMeta(),
});
export type VerifyResolutionResponse = z.infer<typeof verifyResolutionResponseSchema>;

// ---- /suggest-category (optional) -------------------------------------------------

/** A suggestion while the report form is open. /analyze-report still decides. */
export const suggestCategoryRequestSchema = z.object({
  description: z.string().trim().min(1).max(2000).describe('What the resident typed so far.'),
  locale: z.enum(CORE_LOCALES).describe("The app's language. The text may be in another."),
});
export type SuggestCategoryRequest = z.infer<typeof suggestCategoryRequestSchema>;

export const suggestCategoryResponseSchema = z.object({
  category: z
    .enum(ISSUE_CATEGORIES)
    .nullable()
    .describe('Null: the text does not say enough to suggest one.'),
  confidence: z.number().min(0).max(1),
});
export type SuggestCategoryResponse = z.infer<typeof suggestCategoryResponseSchema>;

// ---- /summarize-digest (optional) -------------------------------------------------

const count = z.number().int().min(0).max(1_000_000);

/**
 * The backend owns every figure: it computes them in SQL and sends them. The service
 * only puts them into sentences.
 */
export const summarizeDigestRequestSchema = z.object({
  municipalityId: z.string().min(1).max(100),
  period: z.object({ from: z.iso.date(), to: z.iso.date() }).describe('Both days included.'),
  totals: z.object({
    reported: count.describe('Issues created in the period.'),
    resolved: count.describe('Issues resolved in the period, whenever they were created.'),
    open: count.describe('Issues not yet closed at the end of the period.'),
    overdue: count.describe("Open issues older than the municipality's own limit."),
  }),
  previous: z
    .object({ reported: count, resolved: count })
    .nullable()
    .describe('The same two figures for the period before. Null for a first digest.'),
  medianHoursToResolve: z.number().min(0).max(100_000).nullable(),
  byCategory: z
    .array(z.object({ category: z.enum(ISSUE_CATEGORIES), reported: count, resolved: count }))
    .max(ISSUE_CATEGORIES.length),
  overdueIssues: z
    .array(
      z.object({
        refCode: z.string().regex(REF_CODE_PATTERN),
        category: z.enum(ISSUE_CATEGORIES),
        severity: z.enum(ISSUE_SEVERITIES),
        title: localizedTextSchema,
        daysOpen: count,
      }),
    )
    .max(20)
    .describe('The overdue issues worth naming, most urgent first.'),
  hotspots: z
    .array(z.object({ area: z.string().trim().min(1).max(120), reported: count }))
    .max(10)
    .describe('Areas with the most reports in the period.'),
});
export type SummarizeDigestRequest = z.infer<typeof summarizeDigestRequestSchema>;

export const summarizeDigestResponseSchema = z.object({
  headline: localizedTextSchema,
  summary: localizedTextSchema,
  highlights: z
    .array(
      z.object({
        text: localizedTextSchema,
        refCodes: z
          .array(z.string().regex(REF_CODE_PATTERN))
          .max(20)
          .describe("Only codes that were in the request's `overdueIssues`."),
      }),
    )
    .max(5),
  meta: answerMeta(),
});
export type SummarizeDigestResponse = z.infer<typeof summarizeDigestResponseSchema>;
