import { S3Client } from '@aws-sdk/client-s3';

/**
 * PHOTO BUCKET
 *
 * One S3-compatible bucket (RustFS locally) holds every photo; the databases keep only
 * the object key. The API writes and serves photos, the worker removes the ones nothing
 * points to, so both build their client here with the same limits.
 */

/** Keys the API hands out: `reports/2026/12/med_….jpg`. Anything else is refused. */
export const STORED_PATH_PATTERN =
  /^(reports|resolutions)\/\d{4}\/\d{2}\/med_[0-9a-z]{26}\.(jpg|png|webp)$/;

export const PHOTO_FOLDERS = ['reports', 'resolutions'] as const;
export type PhotoFolder = (typeof PHOTO_FOLDERS)[number];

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
