import { z } from 'zod';
import { REF_CODE_PATTERN, idSchema } from './ids.js';
import { ISSUE_STATUSES } from './issue-status.js';
import { SUPPORTED_LOCALES, localizedTextSchema } from './locale.js';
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
      'The issue it became part of: open it with `GET /v1/issues/{issueId}`, unless `issueStatus` is `rejected`, `duplicate` or `cant_fix`. Null until it is routed.',
    ),
  title: localizedTextSchema.nullable().describe("The issue's title. Null until it is routed."),
  municipalityId: z.string().nullable(),
  submittedAt: z.iso.datetime(),
});
export type MyReport = z.infer<typeof myReportSchema>;

export const myReportsQuerySchema = z.object(pageQueryShape).strict();
