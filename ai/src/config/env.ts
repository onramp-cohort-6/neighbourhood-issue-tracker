import { z } from 'zod';

/**
 * ENVIRONMENT
 *
 * Everything the service reads from outside, checked once at startup. A missing or
 * malformed value stops the service with a message that names the variable, instead
 * of failing later in the middle of a request.
 */
const envSchema = z.object({
  NODE_ENV: z.enum(['development', 'test', 'production']).default('development'),
  AI_HOST: z.string().min(1).default('0.0.0.0'),
  AI_PORT: z.coerce.number().int().min(1).max(65_535).default(8000),
  /** Shared secret with the backend worker, which sends it as a bearer token. */
  CIVIC_AI_TOKEN: z.string().min(16),
  /** What answers the contract. Only the rule-based stub exists so far. */
  AI_PROVIDER: z.enum(['stub']).default('stub'),
  /**
   * Where report photos may be downloaded from, comma-separated: the API's public
   * address (the backend's PUBLIC_API_URL). Nothing else is ever fetched.
   */
  PHOTO_ALLOWED_ORIGINS: z
    .string()
    .default('http://localhost:3000')
    .transform((list) => list.split(',').map((entry) => entry.trim()))
    .pipe(z.array(z.url({ protocol: /^https?$/ })).min(1))
    .transform((urls) => urls.map((url) => new URL(url).origin)),
  /** The API accepts photos of up to 8 MB. */
  PHOTO_MAX_BYTES: z.coerce
    .number()
    .int()
    .min(1)
    .default(8 * 1024 * 1024),
  /** For one photo's whole download. Well inside the worker's 20 s. */
  PHOTO_FETCH_TIMEOUT_MS: z.coerce.number().int().min(1).default(5000),
  LOG_LEVEL: z.enum(['fatal', 'error', 'warn', 'info', 'debug', 'trace', 'silent']).default('info'),
});

export type Env = z.infer<typeof envSchema>;

export function parseEnv(source: NodeJS.ProcessEnv = process.env): Env {
  // An empty value in .env means "not set".
  const set = Object.fromEntries(Object.entries(source).filter(([, value]) => value !== ''));
  const result = envSchema.safeParse(set);
  if (!result.success) {
    throw new Error(`Invalid environment:\n${z.prettifyError(result.error)}`);
  }
  return result.data;
}
