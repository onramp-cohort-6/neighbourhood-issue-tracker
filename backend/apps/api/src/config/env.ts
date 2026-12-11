import { z } from 'zod';

const envSchema = z.object({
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
  /** Signs anonymous device IDs. Changing it invalidates every device ID already issued. */
  DEVICE_ID_SECRET: z.string().min(32),
  /** Signs staff access tokens. Changing it signs every staff member out. */
  JWT_SECRET: z.string().min(32),
  /** Signs the time-limited photo links. */
  MEDIA_URL_SECRET: z.string().min(32),
  /** Where uploaded photos are written. Relative to the backend folder. */
  STORAGE_DIR: z.string().min(1).default('./storage'),
});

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
