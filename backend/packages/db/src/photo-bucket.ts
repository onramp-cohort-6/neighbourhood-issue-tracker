import { S3Client } from '@aws-sdk/client-s3';
import type { PhotoContentType } from '@nit/shared';

/**
 * PHOTO BUCKET
 *
 * One S3-compatible bucket (RustFS locally) holds every photo; the databases keep only
 * the object key. The API writes and serves photos, the worker removes the ones nothing
 * points to, so both build their client here with the same limits.
 */

/**
 * Keys the API hands out. Anything else is refused.
 *
 * - Photos, by month: `reports/2026/12/med_….jpg`.
 * - Logos, by owner: `branding/mun_demo/med_….png` or `branding/platform/med_….png`, so
 *   the logo of one municipality is found without asking the database. Logos are served
 *   and backed up like photos, but are not in PHOTO_FOLDERS, so the worker neither makes
 *   thumbnails for them nor sweeps them as unused.
 * - `branding/2026/12/…` is where logos were kept before; those keys still open.
 */
export const STORED_PATH_PATTERN =
  /^((reports|resolutions|branding)\/\d{4}\/\d{2}|branding\/(platform|mun_[a-z0-9-]{1,80}))\/med_[0-9a-z]{26}\.(jpg|png|webp)$/;

/** A photo's thumbnail is kept beside it: `reports/2026/12/med_….jpg.thumb.webp`. */
const THUMBNAIL_SUFFIX = '.thumb.webp';

export function thumbnailPathOf(path: string): string {
  return `${path}${THUMBNAIL_SUFFIX}`;
}

/** The photo a key is about: the key itself, or the photo a thumbnail was made from. */
export function photoPathOf(key: string): string {
  return key.endsWith(THUMBNAIL_SUFFIX) ? key.slice(0, -THUMBNAIL_SUFFIX.length) : key;
}

/** The type of a stored photo, from the extension the API gave its key. */
export function contentTypeOfPath(path: string): PhotoContentType {
  if (path.endsWith('.png')) return 'image/png';
  return path.endsWith('.webp') ? 'image/webp' : 'image/jpeg';
}

export const PHOTO_FOLDERS = ['reports', 'resolutions'] as const;
export type PhotoFolder = (typeof PHOTO_FOLDERS)[number];
export const LOGO_FOLDER = 'branding';

/** Where the logos of one owner are kept: a municipality's ID, or `platform`. */
export function logoFolderOf(owner: string): string {
  return `${LOGO_FOLDER}/${owner}`;
}

export interface PhotoBucketConfig {
  /** Empty: AWS S3 itself. */
  endpoint?: string;
  region: string;
  accessKeyId: string;
  secretAccessKey: string;
}

// The SDK waits forever by default. Without limits, storage that accepts connections but
// never answers would hold uploads (and the API's start) indefinitely.
const CONNECTION_TIMEOUT_MS = 3_000;
/** Until the response headers arrive. */
const REQUEST_TIMEOUT_MS = 30_000;
/** Silence on the connection, including mid-body: a photo still arriving is never cut off. */
const SOCKET_IDLE_TIMEOUT_MS = 30_000;

export function createPhotoBucketClient(config: PhotoBucketConfig): S3Client {
  return new S3Client({
    endpoint: config.endpoint,
    region: config.region,
    credentials: { accessKeyId: config.accessKeyId, secretAccessKey: config.secretAccessKey },
    // RustFS only routes path-style URLs (endpoint/bucket/key); AWS S3 accepts them too.
    forcePathStyle: true,
    requestHandler: {
      connectionTimeout: CONNECTION_TIMEOUT_MS,
      requestTimeout: REQUEST_TIMEOUT_MS,
      // Without this the SDK only logs a warning when the request timeout passes.
      throwOnRequestTimeout: true,
      // The request timeout stops at the headers; this one also covers a stalled body.
      socketTimeout: SOCKET_IDLE_TIMEOUT_MS,
    },
  });
}
