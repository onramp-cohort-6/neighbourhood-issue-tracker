import { normalisePhoto } from '../media/normalise-photo.js';
import { PhotoError } from '../media/photo-error.js';
import { fetchPhoto, type PhotoFetchOptions } from './http-photo-fetcher.js';

export interface PhotoLoadOptions {
  /**
   * A download that failed in a way that may pass is tried once more, when that second
   * try is sure to end before this time (epoch milliseconds). Unset: never tried again.
   */
  retryBefore?: number;
}

/** For how long, and up to how many bytes, re-encoded photos are kept in memory. */
export interface PhotoReuse {
  ttlMs: number;
  maxBytes: number;
  /** The clock, for tests. */
  now?: () => number;
}

/** Turns a report's photo links into pictures ready for a model: normalised JPEGs. */
export type PhotoLoader = (
  urls: readonly string[],
  options?: PhotoLoadOptions,
) => Promise<Buffer[]>;

/**
 * Downloads and normalises a report's photos, all at once.
 *
 * One bad photo does not sink the report: whatever can be used is used. When none
 * can, a failure is thrown: one that may pass if there is one (the caller answers 503
 * and may be asked again), otherwise the first (the caller answers 422, and the worker
 * falls back to manual review).
 */
export function httpPhotoLoader(options: PhotoFetchOptions & { reuse?: PhotoReuse }): PhotoLoader {
  const kept = options.reuse ? new KeptPhotos(options.reuse) : null;
  const ready = async (url: string, retryBefore?: number) =>
    (await normalisePhoto(await download(url, retryBefore))).jpeg;

  return async (urls, { retryBefore } = {}) => {
    const results = await Promise.allSettled(
      urls.map((url) => {
        const name = kept && nameOf(url);
        return name ? kept.get(name, () => ready(url, retryBefore)) : ready(url, retryBefore);
      }),
    );
    const photos = results.flatMap((result) =>
      result.status === 'fulfilled' ? [result.value] : [],
    );
    if (photos.length > 0) return photos;
    const failures = results.flatMap((result) =>
      result.status === 'rejected' ? [result.reason as Error] : [],
    );
    const passing = failures.find((failure) => failure instanceof PhotoError && failure.mayPass);
    throw passing ?? failures[0] ?? new Error('a report must have a photo');
  };

  /**
   * One download, and a second when the first failed for a reason that may pass: the
   * API was busy or slow for a moment, which is no reason to give up on the report.
   */
  async function download(url: string, retryBefore?: number): Promise<Buffer> {
    try {
      return await fetchPhoto(url, options);
    } catch (error) {
      const inTime = retryBefore !== undefined && Date.now() + options.timeoutMs <= retryBefore;
      if (!(error instanceof PhotoError && error.mayPass && inTime)) throw error;
      return fetchPhoto(url, options);
    }
  }
}

/** What a link names, without its signature: the same photo keeps it from link to link. */
function nameOf(url: string): string | null {
  try {
    const { origin, pathname } = new URL(url);
    return origin + pathname;
  } catch {
    return null;
  }
}

/**
 * Re-encoded photos, kept in memory for a few minutes under what their link names.
 *
 * A report's photos are asked for several times within seconds: to analyse it, to
 * compare it with the issues around it, and again when the worker sends the report a
 * second time. Downloading and re-encoding is most of the time those answers take on a
 * small server, so it is done once.
 *
 * Only a photo that was downloaded with a link the API accepted is kept. A later link to
 * it is not checked by the API again while it is kept: every caller already holds the
 * service's token, and the time is far shorter than the hour a link is valid for.
 */
class KeptPhotos {
  /** In the order they were last used: the first is the one to drop. */
  private readonly photos = new Map<string, { jpeg: Buffer; until: number }>();
  private readonly underWay = new Map<string, Promise<Buffer>>();
  private bytes = 0;

  constructor(private readonly reuse: PhotoReuse) {}

  /** The kept photo, or the one `make` gives, shared by everyone asking meanwhile. */
  get(name: string, make: () => Promise<Buffer>): Promise<Buffer> {
    const now = (this.reuse.now ?? Date.now)();
    const held = this.photos.get(name);
    if (held) {
      this.drop(name);
      if (held.until > now) {
        this.keep(name, held);
        return Promise.resolve(held.jpeg);
      }
    }
    const pending = this.underWay.get(name);
    if (pending) return pending;
    const made = make()
      .then((jpeg) => {
        this.keep(name, { jpeg, until: now + this.reuse.ttlMs });
        return jpeg;
      })
      .finally(() => this.underWay.delete(name));
    this.underWay.set(name, made);
    return made;
  }

  private keep(name: string, photo: { jpeg: Buffer; until: number }): void {
    if (photo.jpeg.length > this.reuse.maxBytes) return;
    this.drop(name);
    this.photos.set(name, photo);
    this.bytes += photo.jpeg.length;
    for (const oldest of this.photos.keys()) {
      if (this.bytes <= this.reuse.maxBytes) break;
      this.drop(oldest);
    }
  }

  private drop(name: string): void {
    const photo = this.photos.get(name);
    if (!photo) return;
    this.photos.delete(name);
    this.bytes -= photo.jpeg.length;
  }
}

/**
 * The first `count` photos of a set, or null when none of them can be used. For work
 * where photos that cannot be used are an answer of their own ("nothing could be
 * compared") and not a refusal of the request. Any other failure is passed on.
 */
export async function usablePhotos(
  load: PhotoLoader,
  urls: readonly string[],
  count: number,
): Promise<Buffer[] | null> {
  try {
    return await load(urls.slice(0, count));
  } catch (error) {
    if (error instanceof PhotoError) return null;
    throw error;
  }
}
