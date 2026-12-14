import { REFRESH_TOKEN_PATTERN } from '@nit/shared';
import { createHash, randomBytes } from 'node:crypto';

/**
 * Refresh tokens look like `ses_<session id>.<secret>`. The session ID finds the row;
 * only a SHA-256 of the secret is stored, so a database leak does not leak sessions.
 * (A fast hash is right here: the secret is 256 random bits, not a password.)
 */
export function newRefreshSecret(): string {
  return randomBytes(32).toString('base64url');
}

export function hashRefreshSecret(secret: string): string {
  return createHash('sha256').update(secret).digest('base64url');
}

export function formatRefreshToken(sessionId: string, secret: string): string {
  return `${sessionId}.${secret}`;
}

export function parseRefreshToken(token: string): { sessionId: string; secret: string } | null {
  if (!REFRESH_TOKEN_PATTERN.test(token)) return null;
  const dot = token.indexOf('.');
  return { sessionId: token.slice(0, dot), secret: token.slice(dot + 1) };
}
