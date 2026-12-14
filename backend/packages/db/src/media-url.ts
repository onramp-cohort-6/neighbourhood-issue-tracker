import { createHmac, timingSafeEqual } from 'node:crypto';

/**
 * SIGNED PHOTO LINKS
 *
 * `/v1/media/<path>?exp=<unix seconds>&sig=<hmac>`: works in a plain <img> tag and
 * expires. The API signs links for the dashboards; the worker signs them for the AI
 * service, which fetches the photos over HTTP instead of reading our disk.
 */
export const MEDIA_URL_TTL_SECONDS = 3600;

function signature(secret: string, path: string, exp: number): string {
  return createHmac('sha256', secret).update(`${path}\n${exp}`).digest('base64url');
}

export function signedMediaPath(
  secret: string,
  path: string,
  now = Date.now(),
  ttlSeconds = MEDIA_URL_TTL_SECONDS,
): string {
  const exp = Math.floor(now / 1000) + ttlSeconds;
  return `/v1/media/${path}?exp=${exp}&sig=${signature(secret, path, exp)}`;
}

export function verifyMediaSignature(
  secret: string,
  path: string,
  exp: unknown,
  sig: unknown,
  now = Date.now(),
): boolean {
  const expires = Number(exp);
  if (typeof sig !== 'string' || !Number.isInteger(expires)) return false;
  if (expires * 1000 < now) return false;
  const expected = Buffer.from(signature(secret, path, expires));
  const given = Buffer.from(sig);
  return given.length === expected.length && timingSafeEqual(given, expected);
}
