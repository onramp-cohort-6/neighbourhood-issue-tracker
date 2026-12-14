import { z } from 'zod';
import { idSchema } from './ids.js';
import { STAFF_ROLES } from './roles.js';

/**
 * STAFF SIGN-IN
 *
 * Short-lived access token (JWT, sent as `Authorization: Bearer …`) plus a long-lived
 * refresh token that is rotated on every use. A refresh token used twice means it was
 * stolen: the whole session is revoked.
 */
export const ACCESS_TOKEN_TTL_SECONDS = 15 * 60;
export const REFRESH_TOKEN_TTL_DAYS = 30;
export const PASSWORD_MIN_LENGTH = 10;
export const PASSWORD_MAX_LENGTH = 200;

/** Failed sign-ins allowed per email in the window before RATE_LIMITED. */
export const LOGIN_MAX_FAILURES = 10;
export const LOGIN_FAILURE_WINDOW_SECONDS = 15 * 60;

export const loginBodySchema = z
  .object({
    email: z
      .email()
      .max(320)
      .transform((email) => email.toLowerCase()),
    password: z.string().min(1).max(PASSWORD_MAX_LENGTH),
  })
  .strict();
export type LoginBody = z.output<typeof loginBodySchema>;

export const REFRESH_TOKEN_PATTERN = /^ses_[0-9a-z]{26}\.[A-Za-z0-9_-]{43}$/;

export const refreshBodySchema = z
  .object({
    refreshToken: z
      .string()
      .regex(REFRESH_TOKEN_PATTERN)
      .describe('From sign-in or the last refresh.'),
  })
  .strict();
export type RefreshBody = z.infer<typeof refreshBodySchema>;

export const tokenPairSchema = z.object({
  accessToken: z.string().describe('Send as `Authorization: Bearer <accessToken>`.'),
  accessTokenExpiresAt: z.iso.datetime(),
  refreshToken: z
    .string()
    .describe('Keep it secret. Use it once to get a new pair; it stops working after that.'),
  refreshTokenExpiresAt: z.iso.datetime(),
});
export type TokenPair = z.infer<typeof tokenPairSchema>;

export const staffProfileSchema = z.object({
  id: idSchema('account'),
  email: z.string(),
  displayName: z.string(),
  role: z.enum(STAFF_ROLES),
  municipalityId: z
    .string()
    .nullable()
    .describe('The municipality this account works for. Null for master admins.'),
});
export type StaffProfile = z.infer<typeof staffProfileSchema>;

export const signInResponseSchema = tokenPairSchema.extend({ staff: staffProfileSchema });
export type SignInResponse = z.infer<typeof signInResponseSchema>;
