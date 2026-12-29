import { z } from 'zod';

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
     * so staff check the category it chose. 0 turns the check off.
     */
    AI_REVIEW_BELOW_CONFIDENCE: z.preprocess(
      (v) => (v === '' ? undefined : v),
      z.coerce.number().min(0).max(1).default(0.5),
    ),
    /** Same secret as the API's: the worker signs photo links for the AI service. */
    MEDIA_URL_SECRET: z.string().min(32).optional(),
    /** The photo bucket, same settings as the API's: the worker removes orphaned photos. */
    S3_ENDPOINT: z.preprocess((v) => (v === '' ? undefined : v), z.url().optional()),
    S3_REGION: z.string().min(1).default('us-east-1'),
    S3_ACCESS_KEY_ID: z.string().min(1),
    S3_SECRET_ACCESS_KEY: z.string().min(1),
    S3_BUCKET: z.string().min(1),
  })
  .refine((env) => !env.CIVIC_AI_URL || (env.CIVIC_AI_TOKEN && env.MEDIA_URL_SECRET), {
    message: 'CIVIC_AI_URL needs CIVIC_AI_TOKEN and MEDIA_URL_SECRET',
  });

export type Env = z.infer<typeof envSchema>;

export const ENV = Symbol('ENV');

export function parseEnv(source: NodeJS.ProcessEnv = process.env): Env {
  const result = envSchema.safeParse(source);
  if (!result.success) {
    throw new Error(`Invalid environment:\n${z.prettifyError(result.error)}`);
  }
  return result.data;
}
