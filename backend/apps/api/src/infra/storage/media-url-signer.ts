import { Inject, Injectable } from '@nestjs/common';
import { createHmac, timingSafeEqual } from 'node:crypto';
import { ENV, type Env } from '../../config/env.js';

export const MEDIA_URL_TTL_SECONDS = 3600;

/**
 * Time-limited links to photos: `/v1/media/<path>?exp=<unix>&sig=<hmac>`. They work
 * in a plain <img> tag (no Authorization header), and expire after an hour, so a
 * copied link stops working. Only the API can make one.
 */
@Injectable()
export class MediaUrlSigner {
  constructor(@Inject(ENV) private readonly env: Env) {}

  url(path: string, now = Date.now()): string {
    const exp = Math.floor(now / 1000) + MEDIA_URL_TTL_SECONDS;
    return `/v1/media/${path}?exp=${exp}&sig=${this.sign(path, exp)}`;
  }

  verify(path: string, exp: unknown, sig: unknown, now = Date.now()): boolean {
    const expires = Number(exp);
    if (typeof sig !== 'string' || !Number.isInteger(expires)) return false;
    if (expires * 1000 < now) return false;
    const expected = Buffer.from(this.sign(path, expires));
    const given = Buffer.from(sig);
    return given.length === expected.length && timingSafeEqual(given, expected);
  }

  private sign(path: string, exp: number): string {
    return createHmac('sha256', this.env.MEDIA_URL_SECRET)
      .update(`${path}\n${exp}`)
      .digest('base64url');
  }
}
