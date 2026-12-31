import { z } from 'zod';
import { MUNICIPALITY_STATUSES } from './accounts.js';
import { REF_CODE_PATTERN, idSchema } from './ids.js';
import { ISSUE_CATEGORIES } from './issue.js';
import { followEmailSchema } from './follow.js';
import { ISSUE_STATUSES } from './issue-status.js';
import {
  CORE_LOCALES,
  SUPPORTED_LOCALES,
  localizedTextSchema,
  type LocalizedText,
} from './locale.js';
import { municipalitySummarySchema, type MunicipalitySummary } from './municipality.js';
import { pageQueryShape } from './pagination.js';

/**
 * REPORTS
 *
 * A report is what a resident sends. The API stores it and answers at once; the
 * worker then classifies it and either creates an issue in the municipality's
 * database or adds an upvote to an existing one. One issue can have many reports.
 */
export const REPORT_STATUSES = [
  /** Stored, waiting for the worker. */
  'received',
  /** Turned into an issue, or added as an upvote to one. */
  'routed',
  /** No municipality covers the location: waiting in the unassigned pool. */
  'unassigned',
] as const;
export type ReportStatus = (typeof REPORT_STATUSES)[number];

export const REPORT_PHOTO_MAX_BYTES = 8 * 1024 * 1024;
export const REPORT_PHOTO_MAX_COUNT = 3;
/** The most report photos kept with one issue, the first report's included. */
export const ISSUE_REPORT_PHOTOS_MAX = 12;
export const PHOTO_CONTENT_TYPES = ['image/jpeg', 'image/png', 'image/webp'] as const;
export type PhotoContentType = (typeof PHOTO_CONTENT_TYPES)[number];
export const REPORT_DESCRIPTION_MAX_LENGTH = 1000;

/** Text fields of `POST /v1/reports` (multipart: these plus `photos`). */
export const submitReportFieldsSchema = z
  .object({
    lat: z.coerce.number().min(-90).max(90),
    lng: z.coerce.number().min(-180).max(180),
    description: z
      .string()
      .trim()
      .max(REPORT_DESCRIPTION_MAX_LENGTH)
      .optional()
      .transform((value) => (value === '' ? undefined : value))
      .meta({ description: 'Optional: what is wrong, in any language.' }),
    locale: z
      .enum(SUPPORTED_LOCALES as [string, ...string[]])
      .default('ar')
      .meta({ description: 'Language the resident wrote in, and the app language.' }),
    separate: z
      .enum(['true', 'false'])
      .default('false')
      .transform((value) => value === 'true')
      .meta({
        description:
          'Send `true` when the resident was shown the open issues nearby and says this is a different one. The report then always becomes an issue of its own; staff see the nearby issue as a possible duplicate.',
      }),
    followEmail: z
      .preprocess((value) => (value === '' ? undefined : value), followEmailSchema.optional())
      .meta({
        description:
          'Optional: an address to email when the status of the resulting issue changes, the same as `POST /v1/issues/{id}/followers`. Kept only until the report is processed; not used when the report is rejected. Where follows are confirmed, the address first gets an email with a link, and no update before that link is opened.',
        example: 'resident@example.org',
      }),
    category: z
      .preprocess(
        (value) => (value === '' ? undefined : value),
        z.enum(ISSUE_CATEGORIES).optional(),
      )
      .meta({
        description:
          'Optional: the category the resident chose or confirmed on the form. Staff see it next to the one the AI decides from the photos; it never replaces that one, except while the AI could not be asked.',
      }),
  })
  .strict();
export type SubmitReportFields = z.output<typeof submitReportFieldsSchema>;

const refCode = z.string().regex(REF_CODE_PATTERN).meta({ example: '7K3Q-9XPA' });

export const reportReceiptSchema = z.object({
  reportId: idSchema('report'),
  refCode: refCode.describe('Show it to the resident: it identifies the report.'),
  status: z.enum(REPORT_STATUSES),
  municipality: municipalitySummarySchema
    .nullable()
    .describe('Who will handle it. Null: no municipality covers the location yet.'),
});
export type ReportReceipt = Omit<z.infer<typeof reportReceiptSchema>, 'municipality'> & {
  municipality: MunicipalitySummary | null;
};

export const myReportSchema = z.object({
  reportId: idSchema('report'),
  refCode,
  status: z.enum(REPORT_STATUSES),
  issueStatus: z
    .enum(ISSUE_STATUSES)
    .nullable()
    .describe('Progress of the issue this report became part of. Null until it is routed.'),
  issueId: idSchema('issue')
    .nullable()
    .describe(
      'The issue it became part of: open it with `GET /v1/issues/{issueId}`, unless `heldBack` is true or `issueStatus` is `rejected`, `duplicate` or `cant_fix`. Null until it is routed.',
    ),
  heldBack: z
    .boolean()
    .describe(
      'True while the issue waits for the municipality to check it: nobody else sees it yet, and `GET /v1/issues/{issueId}` answers 404. Say that the report is being checked.',
    ),
  title: localizedTextSchema.nullable().describe("The issue's title. Null until it is routed."),
  municipalityId: z.string().nullable(),
  submittedAt: z.iso.datetime(),
});
export type MyReport = z.infer<typeof myReportSchema>;

export const myReportsQuerySchema = z.object(pageQueryShape).strict();

/**
 * A report no municipality covers, as the platform admin sees it: where it is and which
 * outline is nearest. Nothing of what the resident wrote or photographed.
 */
export const unassignedReportSchema = z.object({
  reportId: idSchema('report'),
  refCode,
  location: z.object({ lat: z.number(), lng: z.number() }),
  submittedAt: z.iso.datetime(),
  nearest: z
    .object({
      municipalityId: z.string(),
      name: localizedTextSchema,
      status: z.enum(MUNICIPALITY_STATUSES),
      distanceMeters: z
        .number()
        .int()
        .min(0)
        .describe(
          '0 when the outline covers the place: the report then waits only because the municipality is not active.',
        ),
    })
    .nullable()
    .describe('The municipality whose outline is nearest. Null when none has an outline.'),
});
type UnassignedReportShape = z.infer<typeof unassignedReportSchema>;
export type UnassignedReport = Omit<UnassignedReportShape, 'nearest'> & {
  nearest:
    (Omit<NonNullable<UnassignedReportShape['nearest']>, 'name'> & { name: LocalizedText }) | null;
};

export const unassignedReportsQuerySchema = z.object(pageQueryShape).strict();

/** Suggestions a device may ask for in a minute: enough for typing, too few to mine the AI. */
export const CATEGORY_SUGGESTIONS_PER_MINUTE = 20;
/** Below this, a suggestion is not worth showing; the form should suggest nothing. */
export const CATEGORY_SUGGESTION_MIN_CONFIDENCE = 0.5;

export const categorySuggestionBodySchema = z
  .object({
    description: z
      .string()
      .trim()
      .min(3)
      .max(REPORT_DESCRIPTION_MAX_LENGTH)
      .meta({ description: 'What the resident has typed so far, in any language.' }),
    locale: z
      .enum(CORE_LOCALES)
      .default('ar')
      .meta({ description: "The app's language. The text may be in another one." }),
    lat: z.number().min(-90).max(90).optional().meta({
      description:
        'Where the pin is, with `lng`: the answer then names the team that would handle it.',
    }),
    lng: z.number().min(-180).max(180).optional(),
  })
  .strict()
  .refine((body) => (body.lat === undefined) === (body.lng === undefined), {
    message: 'Send lat and lng together',
    params: { code: 'REQUIRED' },
    path: ['lng'],
  });
export type CategorySuggestionBody = z.output<typeof categorySuggestionBodySchema>;

export const categorySuggestionSchema = z.object({
  category: z
    .enum(ISSUE_CATEGORIES)
    .nullable()
    .describe('The category to preselect, or null: the text does not say enough.'),
  confidence: z.number().min(0).max(1).describe('How sure the suggestion is, 0 to 1.'),
  team: z
    .object({ name: localizedTextSchema })
    .nullable()
    .describe(
      'The team that handles this category where the pin is, to show as "this goes to ...". Null without `lat` and `lng`, outside every municipality, without a category, or when not exactly one team handles it. A hint: the team is decided after the report is sent.',
    ),
});
export type CategorySuggestion = z.infer<typeof categorySuggestionSchema>;
