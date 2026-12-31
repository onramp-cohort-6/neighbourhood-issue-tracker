import { checkMailEnv, mailEnvShape } from '@nit/mail';
import { z } from 'zod';

const envSchema = z
  .object({
    NODE_ENV: z.enum(['development', 'test', 'production']).default('development'),
    API_PORT: z.coerce.number().int().min(1).max(65535).default(3000),
    CORS_ORIGINS: z
      .string()
      .default('')
      .transform((value) =>
        value
          .split(',')
          .map((origin) => origin.trim())
          .filter(Boolean),
      ),
    MAIN_DATABASE_URL: z.string().min(1),
    REDIS_URL: z.string().min(1),
    /**
     * Name of the secret holding the password new municipality databases are reached
     * with. Only the name is stored in each municipality's db_ref, never the password.
     */
    TENANT_DB_PASSWORD_SECRET: z.string().min(1).default('TENANT_DB_PASSWORD'),
    /** Signs anonymous device IDs. Changing it invalidates every device ID already issued. */
    DEVICE_ID_SECRET: z.string().min(32),
    /** New device IDs one network address may get per hour. 0 turns the limit off. */
    DEVICES_PER_ADDRESS_PER_HOUR: z.coerce.number().int().min(0).default(60),
    /**
     * Devices at one network address that may support the same issue in a day. Mobile
     * networks share addresses, so it is not one. 0 turns the limit off.
     */
    SUPPORTS_PER_ADDRESS_PER_ISSUE_PER_DAY: z.coerce.number().int().min(0).default(10),
    /**
     * How many proxies stand between the internet and the API (a load balancer, Caddy, …).
     * With the wrong number, every resident seems to come from the proxy's address.
     */
    TRUST_PROXY_HOPS: z.coerce.number().int().min(0).max(5).default(0),
    /** Signs staff access tokens. Changing it signs every staff member out. */
    JWT_SECRET: z.string().min(32),
    /** Signs the time-limited photo links. */
    MEDIA_URL_SECRET: z.string().min(32),
    /**
     * S3-compatible storage for photos (RustFS locally). Leave the endpoint empty to use
     * AWS S3 itself.
     */
    S3_ENDPOINT: z.preprocess((value) => (value === '' ? undefined : value), z.url().optional()),
    S3_REGION: z.string().min(1).default('us-east-1'),
    S3_ACCESS_KEY_ID: z.string().min(1),
    S3_SECRET_ACCESS_KEY: z.string().min(1),
    S3_BUCKET: z.string().min(1),
    /**
     * The AI service (docs/ai-contract.md). The API only asks it for category suggestions;
     * without it, suggestions come from keywords.
     */
    CIVIC_AI_URL: z.preprocess((value) => (value === '' ? undefined : value), z.url().optional()),
    CIVIC_AI_TOKEN: z.preprocess(
      (value) => (value === '' ? undefined : value),
      z.string().min(16).optional(),
    ),
    /**
     * The staff dashboard page where a setup link is opened; `{token}` is replaced by the
     * setup token. Used in invite and password-reset emails.
     */
    /** An open issue is due for a "still there?" check this many days after it was reported or last confirmed. */
    STILL_THERE_AFTER_DAYS: z.coerce.number().int().min(1).max(365).default(14),
    STAFF_SETUP_URL: z
      .string()
      .refine((value) => value.includes('{token}'), 'must contain {token}')
      .default('http://localhost:3001/setup-password?token={token}'),
    /**
     * The page of the resident app that confirms a follow, with `{token}`: the same value
     * as the worker's, which writes the link. Set: an address gets updates about an issue
     * only after it opened the link of a confirmation email. Unset: a follow counts at once.
     */
    FOLLOW_CONFIRM_URL: z.preprocess(
      (v) => (v === '' ? undefined : v),
      z
        .string()
        .refine((value) => value.includes('{token}'), 'must contain {token}')
        .optional(),
    ),
    /** Serves the API docs (Swagger) at `/v1/docs`. `false` hides them: the routes answer 404. */
    API_DOCS_ENABLED: z
      .preprocess(
        (value) => (value === '' ? undefined : value),
        z.enum(['true', 'false']).optional(),
      )
      .transform((value) => value !== 'false'),
    /** Lets a monitoring tool read `GET /v1/metrics`. Unset: the route answers 404. */
    METRICS_TOKEN: z.preprocess((v) => (v === '' ? undefined : v), z.string().min(16).optional()),
    /** Email: SMTP_HOST, SMTP_PORT, SMTP_USER, SMTP_PASSWORD, SMTP_SECURE, MAIL_FROM. */
    ...mailEnvShape,
  })
  .superRefine(checkMailEnv);

export type Env = z.infer<typeof envSchema>;

/** Injection token for the validated environment. */
export const ENV = Symbol('ENV');

/** Validates the environment once at startup; a bad config stops the process. */
export function parseEnv(source: NodeJS.ProcessEnv = process.env): Env {
  const result = envSchema.safeParse(source);
  if (!result.success) {
    throw new Error(`Invalid environment:\n${z.prettifyError(result.error)}`);
  }
  return result.data;
}
