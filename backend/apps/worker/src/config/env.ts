import { checkMailEnv, mailEnvShape } from '@nit/mail';
import { REOPEN_WINDOW_DAYS } from '@nit/shared';
import { z } from 'zod';

/** A link template: it must hold its placeholder. */
const link = (part: string, fallback: string) => z.string().includes(part).default(fallback);

/** A number of days; 0 or unset keeps for ever. Never shorter than an issue can be reopened. */
const retentionDays = z.preprocess(
  (v) => (v === '' ? undefined : v),
  z.coerce
    .number()
    .int()
    .max(36_500)
    .refine((days) => days === 0 || days >= REOPEN_WINDOW_DAYS, {
      message: `0 (keep) or at least ${REOPEN_WINDOW_DAYS} days: a resolved issue can be reopened that long`,
    })
    .default(0),
);

const envSchema = z
  .object({
    NODE_ENV: z.enum(['development', 'test', 'production']).default('development'),
    MAIN_DATABASE_URL: z.string().min(1),
    REDIS_URL: z.string().min(1),
    /** The AI service. Unset: a fake with fixed rules is used (development). */
    // An empty value in .env means "not set".
    CIVIC_AI_URL: z.preprocess((v) => (v === '' ? undefined : v), z.url().optional()),
    /** Shared with the AI service, which refuses tokens shorter than 16 characters. */
    CIVIC_AI_TOKEN: z.preprocess((v) => (v === '' ? undefined : v), z.string().min(16).optional()),
    /** Base URL of the API, for the photo links the AI service downloads. */
    PUBLIC_API_URL: z.url().default('http://localhost:3000'),
    /**
     * Where the AI service downloads photos from, when it reaches the API by another address
     * than the public one (in docker-compose.prod.yml: http://api:3000, inside the network).
     * Unset: PUBLIC_API_URL. The AI service's PHOTO_ALLOWED_ORIGINS must name the same origin.
     */
    CIVIC_AI_PHOTO_BASE_URL: z.preprocess((v) => (v === '' ? undefined : v), z.url().optional()),
    /**
     * An analysis the AI is less sure of than this (0 to 1) marks the issue `needsReview`,
     * so staff check what it chose; a "not a civic issue" below it goes to staff and is
     * not rejected. 0 turns the check off. 0.9 because the model in use was measured
     * never to state less than 0.8: a lower threshold catches nothing.
     */
    AI_REVIEW_BELOW_CONFIDENCE: z.preprocess(
      (v) => (v === '' ? undefined : v),
      z.coerce.number().min(0).max(1).default(0.9),
    ),
    /** Same secret as the API's: signs photo links for the AI and makes unsubscribe tokens. */
    MEDIA_URL_SECRET: z.string().min(32),
    /** Links in emails to followers: the page of one issue, and the page that ends a follow. */
    PUBLIC_ISSUE_URL: link('{issueId}', 'http://localhost:3001/resident?issue={issueId}'),
    UNSUBSCRIBE_URL: link('{token}', 'http://localhost:3001/unsubscribe?token={token}'),
    /**
     * Same as the API's: the page that confirms a follow, for the link of the confirmation
     * email. Unset: no confirmation is asked for, and a confirmation job fails.
     */
    FOLLOW_CONFIRM_URL: z.preprocess(
      (v) => (v === '' ? undefined : v),
      z.string().includes('{token}').optional(),
    ),
    /** Same as the API's: followers are asked about an open issue this many days old. */
    STILL_THERE_AFTER_DAYS: z.coerce.number().int().min(1).max(365).default(14),
    /**
     * Days after an issue is closed until the reports behind it are deleted: the resident's
     * words, place and device. A report that was given up on goes as many days after it came.
     */
    REPORT_RETENTION_DAYS: retentionDays,
    /** Days after an issue is closed until its photos are deleted. The issue itself stays. */
    PHOTO_RETENTION_DAYS: retentionDays,
    ...mailEnvShape,
    /** The photo bucket, same settings as the API's: the worker removes orphaned photos. */
    S3_ENDPOINT: z.preprocess((v) => (v === '' ? undefined : v), z.url().optional()),
    S3_REGION: z.string().min(1).default('us-east-1'),
    S3_ACCESS_KEY_ID: z.string().min(1),
    S3_SECRET_ACCESS_KEY: z.string().min(1),
    S3_BUCKET: z.string().min(1),
  })
  .refine((env) => !env.CIVIC_AI_URL || env.CIVIC_AI_TOKEN, {
    message: 'CIVIC_AI_URL needs CIVIC_AI_TOKEN',
  })
  .refine(
    ({ REPORT_RETENTION_DAYS: reports, PHOTO_RETENTION_DAYS: photos }) =>
      photos === 0 || (reports > 0 && reports <= photos),
    {
      path: ['PHOTO_RETENTION_DAYS'],
      message:
        'set REPORT_RETENTION_DAYS too, to the same number of days or fewer: a photo stays while its report does',
    },
  )
  .superRefine(checkMailEnv);

export type Env = z.infer<typeof envSchema>;

export const ENV = Symbol('ENV');

export function parseEnv(source: NodeJS.ProcessEnv = process.env): Env {
  const result = envSchema.safeParse(source);
  if (!result.success) {
    throw new Error(`Invalid environment:\n${z.prettifyError(result.error)}`);
  }
  return result.data;
}
