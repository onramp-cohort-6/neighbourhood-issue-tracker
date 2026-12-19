import { normalisePhoto } from '../media/normalise-photo.js';
import { fetchPhoto, type PhotoFetchOptions } from './http-photo-fetcher.js';

/** Turns a report's photo links into pictures ready for a model: normalised JPEGs. */
export type PhotoLoader = (urls: readonly string[]) => Promise<Buffer[]>;

/**
 * Downloads and normalises a report's photos, all at once.
 *
 * One bad photo does not sink the report: whatever can be used is used. When none
 * can, the first failure is thrown, the caller answers 422, and the worker falls
 * back to manual review.
 */
export function httpPhotoLoader(options: PhotoFetchOptions): PhotoLoader {
  return async (urls) => {
    const results = await Promise.allSettled(
      urls.map(async (url) => (await normalisePhoto(await fetchPhoto(url, options))).jpeg),
    );
    const photos = results.flatMap((result) =>
      result.status === 'fulfilled' ? [result.value] : [],
    );
    if (photos.length > 0) return photos;
    const failed = results.find((result) => result.status === 'rejected');
    throw failed ? (failed.reason as Error) : new Error('a report must have a photo');
  };
}
