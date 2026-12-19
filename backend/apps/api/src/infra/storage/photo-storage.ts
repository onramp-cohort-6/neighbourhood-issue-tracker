import {
  CreateBucketCommand,
  DeleteObjectCommand,
  GetObjectCommand,
  HeadBucketCommand,
  NoSuchKey,
  NotFound,
  PutObjectCommand,
  S3Client,
} from '@aws-sdk/client-s3';
import {
  Inject,
  Injectable,
  Logger,
  type OnModuleDestroy,
  type OnModuleInit,
} from '@nestjs/common';
import { newId, type StoredPhoto } from '@nit/db';
import type { PhotoContentType } from '@nit/shared';
import type { Readable } from 'node:stream';
import { ENV, type Env } from '../../config/env.js';
import { extensionOf } from './image-type.js';

export type PhotoFolder = 'reports' | 'resolutions';

/** Keys the storage hands out: `reports/2026/12/med_….jpg`. Anything else is refused. */
export const STORED_PATH_PATTERN =
  /^(reports|resolutions)\/\d{4}\/\d{2}\/med_[0-9a-z]{26}\.(jpg|png|webp)$/;

// The SDK waits forever by default. Without limits, storage that accepts connections but
// never answers would hold uploads (and the API's start) indefinitely.
const CONNECTION_TIMEOUT_MS = 3_000;
/** Until the response headers arrive. */
const REQUEST_TIMEOUT_MS = 30_000;
/** Silence on the connection, including mid-body: a photo still arriving is never cut off. */
const SOCKET_IDLE_TIMEOUT_MS = 30_000;
const BUCKET_SETUP_TIMEOUT_MS = 5_000;

/**
 * Photos in an S3-compatible bucket (RustFS locally, see docker-compose.yml); only the
 * object key is kept in the database, never a URL. Several API instances share the
 * bucket. Callers only see this class, so changing the provider changes this file only.
 */
@Injectable()
export class PhotoStorage implements OnModuleInit, OnModuleDestroy {
  private readonly logger = new Logger(PhotoStorage.name);
  private readonly client: S3Client;
  private readonly bucket: string;

  constructor(@Inject(ENV) private readonly env: Env) {
    this.bucket = env.S3_BUCKET;
    this.client = new S3Client({
      endpoint: env.S3_ENDPOINT,
      region: env.S3_REGION,
      credentials: {
        accessKeyId: env.S3_ACCESS_KEY_ID,
        secretAccessKey: env.S3_SECRET_ACCESS_KEY,
      },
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

  async onModuleInit(): Promise<void> {
    // In production the bucket is created with the infrastructure, not by the API.
    if (this.env.NODE_ENV !== 'production') await this.ensureBucket();
  }

  onModuleDestroy(): void {
    this.client.destroy();
  }

  async save(
    folder: PhotoFolder,
    photo: { bytes: Buffer; contentType: PhotoContentType },
    now = new Date(),
  ): Promise<StoredPhoto> {
    const month = String(now.getUTCMonth() + 1).padStart(2, '0');
    // A fresh random ID per photo, so a key is never reused or overwritten.
    const path = `${folder}/${now.getUTCFullYear()}/${month}/${newId('media')}.${extensionOf(photo.contentType)}`;
    await this.client.send(
      new PutObjectCommand({
        Bucket: this.bucket,
        Key: path,
        Body: photo.bytes,
        ContentType: photo.contentType,
      }),
    );
    return { path, contentType: photo.contentType, bytes: photo.bytes.length };
  }

  /** Deletes stored photos, e.g. when the record they belonged to was not saved. */
  async remove(paths: readonly string[]): Promise<void> {
    const results = await Promise.allSettled(
      paths
        .filter((path) => STORED_PATH_PATTERN.test(path))
        .map((path) =>
          this.client.send(new DeleteObjectCommand({ Bucket: this.bucket, Key: path })),
        ),
    );
    const failed = results.filter((result) => result.status === 'rejected').length;
    if (failed > 0) this.logger.warn(`Could not delete ${failed} orphaned photo(s)`);
  }

  /** A stored photo, or null when the key is not one we issued or the object is gone. */
  async open(path: string): Promise<{ stream: Readable; bytes: number } | null> {
    if (!STORED_PATH_PATTERN.test(path)) return null;
    try {
      const object = await this.client.send(
        new GetObjectCommand({ Bucket: this.bucket, Key: path }),
      );
      if (!object.Body) return null;
      return { stream: object.Body as Readable, bytes: object.ContentLength ?? 0 };
    } catch (error) {
      if (error instanceof NoSuchKey) return null;
      // Storage down or misconfigured: a server error, not a missing photo.
      throw error;
    }
  }

  private async ensureBucket(): Promise<void> {
    const abortSignal = AbortSignal.timeout(BUCKET_SETUP_TIMEOUT_MS);
    try {
      if (await this.bucketExists(abortSignal)) return;
      await this.client.send(new CreateBucketCommand({ Bucket: this.bucket }), { abortSignal });
      this.logger.log(`Created bucket "${this.bucket}"`);
    } catch (error) {
      // Only photo uploads and downloads need storage, so the API starts anyway.
      this.logger.warn(
        `Could not set up bucket "${this.bucket}" at ${this.env.S3_ENDPOINT ?? 'AWS S3'}. ` +
          `Is storage running? Try \`pnpm infra:up\`. ${String(error)}`,
      );
    }
  }

  private async bucketExists(abortSignal: AbortSignal): Promise<boolean> {
    try {
      await this.client.send(new HeadBucketCommand({ Bucket: this.bucket }), { abortSignal });
      return true;
    } catch (error) {
      if (error instanceof NotFound) return false;
      throw error;
    }
  }
}
