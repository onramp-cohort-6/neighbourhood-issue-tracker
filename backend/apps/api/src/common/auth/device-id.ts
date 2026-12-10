import { DEVICE_ID_PATTERN } from '@nit/shared';
import { createHmac, randomBytes, timingSafeEqual } from 'node:crypto';

function sign(randomPart: string, secret: string): string {
  return createHmac('sha256', secret).update(`dev_${randomPart}`).digest('base64url');
}

/**
 * A new anonymous device ID. It is signed rather than stored, so checking one needs no
 * database: a valid signature proves this server issued it.
 */
export function issueDeviceId(secret: string): string {
  const randomPart = randomBytes(16).toString('base64url');
  return `dev_${randomPart}.${sign(randomPart, secret)}`;
}

/** True only for an ID this server issued with this secret. */
export function isValidDeviceId(deviceId: unknown, secret: string): deviceId is string {
  if (typeof deviceId !== 'string' || !DEVICE_ID_PATTERN.test(deviceId)) return false;
  const [randomPart, signature] = deviceId.slice('dev_'.length).split('.') as [string, string];
  const expected = Buffer.from(sign(randomPart, secret));
  const given = Buffer.from(signature);
  return given.length === expected.length && timingSafeEqual(given, expected);
}

/** The random part only: short and unique, used to key counters. */
export function deviceKey(deviceId: string): string {
  return deviceId.slice('dev_'.length, deviceId.indexOf('.'));
}
