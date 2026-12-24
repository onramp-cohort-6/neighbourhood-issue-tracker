import { Inject, Injectable } from '@nestjs/common';
import { signedMediaPath, thumbnailPathOf, verifyMediaSignature } from '@nit/db';
import { ENV, type Env } from '../../config/env.js';

export { MEDIA_URL_TTL_SECONDS } from '@nit/db';

/**
 * Time-limited links to photos (see `signedMediaPath` in @nit/db). They work in a
 * plain <img> tag and expire after an hour, so a copied link stops working.
 */
@Injectable()
export class MediaUrlSigner {
  constructor(@Inject(ENV) private readonly env: Env) {}

  url(path: string, now = Date.now()): string {
    return signedMediaPath(this.env.MEDIA_URL_SECRET, path, now);
  }

  /** The two links every photo is returned with. */
  links(path: string): { url: string; thumbnailUrl: string } {
    return { url: this.url(path), thumbnailUrl: this.url(thumbnailPathOf(path)) };
  }

  verify(path: string, exp: unknown, sig: unknown, now = Date.now()): boolean {
    return verifyMediaSignature(this.env.MEDIA_URL_SECRET, path, exp, sig, now);
  }
}
