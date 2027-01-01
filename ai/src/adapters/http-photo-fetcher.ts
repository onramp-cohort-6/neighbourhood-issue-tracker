import { PhotoError } from '../media/photo-error.js';

export interface PhotoFetchOptions {
  /** Origins photos may come from, e.g. `http://localhost:3000`. Normally just the API. */
  allowedOrigins: readonly string[];
  maxBytes: number;
  /** For the whole download, redirects included. */
  timeoutMs: number;
}

const MAX_REDIRECTS = 3;
/** Statuses under 500 that speak of the moment and not of the photo: slow, or too many requests. */
const BUSY_STATUSES = new Set([408, 429]);

/**
 * Downloads one report photo.
 *
 * The URL comes from a request body, so it is treated as hostile: this service will
 * only ever call the origins it was configured with. Without that, anyone holding the
 * token could make it fetch internal addresses on their behalf. A redirect is a new
 * URL and passes the same check before it is followed.
 */
export async function fetchPhoto(rawUrl: string, options: PhotoFetchOptions): Promise<Buffer> {
  const signal = AbortSignal.timeout(options.timeoutMs);
  let url = allowed(rawUrl, options.allowedOrigins);
  try {
    for (let hop = 0; hop <= MAX_REDIRECTS; hop += 1) {
      const response = await fetch(url, { redirect: 'manual', signal });
      if (response.status >= 300 && response.status < 400) {
        await response.body?.cancel();
        const location = response.headers.get('location');
        if (!location) throw new PhotoError('unreachable', 'redirect without a location');
        url = allowed(new URL(location, url).toString(), options.allowedOrigins);
        continue;
      }
      if (!response.ok) {
        await response.body?.cancel();
        throw new PhotoError('unreachable', `status ${response.status}`, {
          mayPass: BUSY_STATUSES.has(response.status) || response.status >= 500,
        });
      }
      return await readUpTo(response, options.maxBytes);
    }
    throw new PhotoError('unreachable', 'too many redirects');
  } catch (error) {
    if (error instanceof PhotoError) throw error;
    // The connection failed or ran out of time: nothing says the photo itself is bad.
    throw new PhotoError(signal.aborted ? 'timed_out' : 'unreachable', undefined, {
      mayPass: true,
    });
  }
}

function allowed(rawUrl: string, allowedOrigins: readonly string[]): URL {
  let url: URL;
  try {
    url = new URL(rawUrl);
  } catch {
    throw new PhotoError('origin_not_allowed', 'not a URL');
  }
  if (!allowedOrigins.includes(url.origin)) throw new PhotoError('origin_not_allowed');
  return url;
}

/** Stops as soon as the limit is passed, whether or not the server announced a size. */
async function readUpTo(response: Response, maxBytes: number): Promise<Buffer> {
  if (Number(response.headers.get('content-length') ?? 0) > maxBytes) {
    await response.body?.cancel();
    throw new PhotoError('too_large');
  }
  if (!response.body) return Buffer.alloc(0);

  const chunks: Uint8Array[] = [];
  let received = 0;
  const reader = response.body.getReader();
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    received += value.byteLength;
    if (received > maxBytes) {
      await reader.cancel();
      throw new PhotoError('too_large');
    }
    chunks.push(value);
  }
  return Buffer.concat(chunks);
}
