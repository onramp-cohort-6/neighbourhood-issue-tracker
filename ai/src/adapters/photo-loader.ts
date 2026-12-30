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
export function httpPhotoLoader(options: PhotoFetchOptions): PhotoLoader {
  return async (urls, { retryBefore } = {}) => {
    const results = await Promise.allSettled(
      urls.map(async (url) => (await normalisePhoto(await download(url, retryBefore))).jpeg),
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
