import { z } from 'zod';

/**
 * ENVIRONMENT
 *
 * Everything the service reads from outside, checked once at startup. A missing or
 * malformed value stops the service with a message that names the variable, instead
 * of failing later in the middle of a request.
 */
/** A switch: "true" or "false", off when not set. */
const flag = z
  .enum(['true', 'false'])
  .default('false')
  .transform((value) => value === 'true');

const envSchema = z
  .object({
    NODE_ENV: z.enum(['development', 'test', 'production']).default('development'),
    AI_HOST: z.string().min(1).default('0.0.0.0'),
    AI_PORT: z.coerce.number().int().min(1).max(65_535).default(8000),
    /** Shared secret with the backend worker, which sends it as a bearer token. */
    CIVIC_AI_TOKEN: z.string().min(16),
    /** What answers the contract: fixed keyword rules, or a model through OpenRouter. */
    AI_PROVIDER: z.enum(['stub', 'openrouter']).default('stub'),
    /**
     * The stub downloads the photos of a report, and refuses it when it cannot: shows a
     * wrong photo address without a model (.github/workflows/link.yml).
     */
    AI_STUB_CHECK_PHOTOS: flag,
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
    /**
     * For how long a re-encoded photo is kept in memory, so that the questions asked
     * about one report within seconds download and re-encode it once. 0: never kept.
     */
    PHOTO_REUSE_SECONDS: z.coerce.number().int().min(0).max(3600).default(300),
    /** The most memory the kept photos may take; the one used longest ago goes first. */
    PHOTO_REUSE_MAX_BYTES: z.coerce
      .number()
      .int()
      .min(0)
      .default(32 * 1024 * 1024),
    /** Models are reached through OpenRouter. Not needed while AI_PROVIDER is the stub. */
    OPENROUTER_API_KEY: z.string().min(20).optional(),
    /** In OpenRouter's `vendor/model` form. Chosen by benchmark, so it has no default. */
    OPENROUTER_MODEL: z
      .string()
      .regex(/^[^/\s]+\/[^\s]+$/)
      .optional(),
    /**
     * How much the model may reason before answering. Less is faster and cheaper.
     * Unset: the model's own default.
     */
    OPENROUTER_REASONING_EFFORT: z.enum(['none', 'minimal', 'low', 'medium', 'high']).optional(),
    /**
     * The model that turns an issue into a vector for the duplicate search, in
     * OpenRouter's `vendor/model` form. Unset: analyses carry no vector. Changing it
     * means embedding every stored issue again.
     */
    OPENROUTER_EMBEDDING_MODEL: z
      .string()
      .regex(/^[^/\s]+\/[^\s]+$/)
      .optional(),
    /** The length of the backend's vector column. A vector of another length is not sent. */
    EMBEDDING_DIMENSIONS: z.coerce.number().int().min(16).max(8192).default(1024),
    /** The most the service may spend on models in one UTC day; then it declines. */
    AI_DAILY_BUDGET_USD: z.coerce.number().min(0).default(2),
    /**
     * The most a model may write in one answer, its reasoning included. An answer cut
     * off by this limit is thrown away, so keep room above what answers need.
     */
    AI_MAX_OUTPUT_TOKENS: z.coerce.number().int().min(256).max(16_000).default(2000),
    /** One request's whole time budget. Under the worker's 20 s, so we answer first. */
    AI_REQUEST_DEADLINE_MS: z.coerce.number().int().min(1000).max(19_000).default(17_000),
    /**
     * How long an answer is reused for an identical request (same instructions, text
     * and photos), in seconds. 0 turns reuse off. Kept in memory only.
     */
    AI_CACHE_TTL_SECONDS: z.coerce.number().int().min(0).max(86_400).default(3600),
    /**
     * How many requests may do model work at once; the rest wait their turn. One
     * backend worker sends at most four analyses and two translations at a time, so
     * 8 or more for each worker that runs.
     */
    AI_MAX_CONCURRENT_REQUESTS: z.coerce.number().int().min(1).max(64).default(8),
    /**
     * The optional endpoints of the contract. Each is off unless set to `true`; while
     * off, its route does not exist and the backend does without it.
     */
    FEATURE_SUMMARIZE_DIGEST: flag,
    FEATURE_MATCH_DUPLICATE: flag,
    FEATURE_VERIFY_RESOLUTION: flag,
    FEATURE_SUGGEST_CATEGORY: flag,
    /**
     * For /match-duplicate: a candidate whose vector is less similar to the report's
     * than this is not compared at all. The scale depends on the embedding model, so
     * there is no default: unset, similarity only orders the candidates.
     */
    DUPLICATE_SIMILARITY_FLOOR: z.coerce.number().min(-1).max(1).optional(),
    LOG_LEVEL: z
      .enum(['fatal', 'error', 'warn', 'info', 'debug', 'trace', 'silent'])
      .default('info'),
  })
  .superRefine((env, ctx) => {
    if (env.AI_PROVIDER !== 'openrouter') return;
    for (const name of ['OPENROUTER_API_KEY', 'OPENROUTER_MODEL'] as const) {
      if (!env[name]) {
        ctx.addIssue({
          code: 'custom',
          path: [name],
          message: 'Required when AI_PROVIDER is openrouter',
        });
      }
    }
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
