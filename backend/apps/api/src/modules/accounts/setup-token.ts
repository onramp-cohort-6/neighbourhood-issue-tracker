import { SETUP_TOKEN_PATTERN } from '@nit/shared';
import { createHash, randomBytes, timingSafeEqual } from 'node:crypto';

/**
 * Setup tokens look like `tok_<token id>.<secret>`. The ID finds the row; only a
 * SHA-256 of the secret is stored. Same scheme as refresh tokens: the secret is 256
 * random bits, so a fast hash is right.
 */
export function newSetupSecret(): string {
  return randomBytes(32).toString('base64url');
}

export function hashSetupSecret(secret: string): string {
  return createHash('sha256').update(secret).digest('base64url');
}

export function formatSetupToken(tokenId: string, secret: string): string {
  return `${tokenId}.${secret}`;
}

export function parseSetupToken(token: string): { tokenId: string; secret: string } | null {
  if (!SETUP_TOKEN_PATTERN.test(token)) return null;
  const dot = token.indexOf('.');
  return { tokenId: token.slice(0, dot), secret: token.slice(dot + 1) };
}

export function sameHash(a: string, b: string): boolean {
  const left = Buffer.from(a);
  const right = Buffer.from(b);
  return left.length === right.length && timingSafeEqual(left, right);
}

/**
 * Password hash of an account that has not chosen a password yet. It is not a scrypt
 * hash, so no password can ever match it.
 */
export const UNSET_PASSWORD_PREFIX = 'unset$';

export function unsetPasswordHash(): string {
  return `${UNSET_PASSWORD_PREFIX}${randomBytes(16).toString('base64url')}`;
}
