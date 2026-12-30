import {
  CreateBucketCommand,
  DeleteObjectCommand,
  GetObjectCommand,
  HeadBucketCommand,
  NoSuchKey,
  NotFound,
  PutObjectCommand,
  type S3Client,
} from '@aws-sdk/client-s3';
import {
  Inject,
  Injectable,
  Logger,
  type OnModuleDestroy,
  type OnModuleInit,
} from '@nestjs/common';
import {
  STORED_PATH_PATTERN,
  createPhotoBucketClient,
  newId,
  photoPathOf,
  thumbnailPathOf,
  type PhotoFolder,
  logoFolderOf,
  type StoredPhoto,
} from '@nit/db';
import type { PhotoContentType } from '@nit/shared';
import type { Readable } from 'node:stream';
import { ENV, type Env } from '../../config/env.js';
import { extensionOf } from './image-type.js';

export { STORED_PATH_PATTERN, type PhotoFolder };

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
    this.client = createPhotoBucketClient({
      endpoint: env.S3_ENDPOINT,
      region: env.S3_REGION,
      accessKeyId: env.S3_ACCESS_KEY_ID,
      secretAccessKey: env.S3_SECRET_ACCESS_KEY,
    });
  }

  async onModuleInit(): Promise<void> {
    // In production the bucket is created with the infrastructure, not by the API.
    if (this.env.NODE_ENV !== 'production') await this.ensureBucket();
  }

  onModuleDestroy(): void {
    this.client.destroy();
  }

  /** A report or resolution photo, filed by month. */
  async save(
    folder: PhotoFolder,
    photo: { bytes: Buffer; contentType: PhotoContentType },
    now = new Date(),
  ): Promise<StoredPhoto> {
    const month = String(now.getUTCMonth() + 1).padStart(2, '0');
    return this.saveIn(`${folder}/${now.getUTCFullYear()}/${month}`, photo);
  }

  /** The logo of a municipality (its ID) or of the platform, filed under its owner. */
  async saveLogo(
    owner: string,
    logo: { bytes: Buffer; contentType: PhotoContentType },
  ): Promise<StoredPhoto> {
    return this.saveIn(logoFolderOf(owner), logo);
  }

  private async saveIn(
    folder: string,
    photo: { bytes: Buffer; contentType: PhotoContentType },
  ): Promise<StoredPhoto> {
    // A fresh random ID per file, so a key is never reused or overwritten.
    const path = `${folder}/${newId('media')}.${extensionOf(photo.contentType)}`;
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

  /** Deletes stored photos and their thumbnails, e.g. when the record they belonged to was not saved. */
  async remove(paths: readonly string[]): Promise<void> {
    const results = await Promise.allSettled(
      paths
        .filter((path) => STORED_PATH_PATTERN.test(path))
        .flatMap((path) => [path, thumbnailPathOf(path)])
        .map((path) =>
          this.client.send(new DeleteObjectCommand({ Bucket: this.bucket, Key: path })),
        ),
    );
    const failed = results.filter((result) => result.status === 'rejected').length;
    if (failed > 0) this.logger.warn(`Could not delete ${failed} orphaned photo(s)`);
  }

  /** Throws when the bucket cannot be reached with our credentials (for the health check). */
  async ping(abortSignal: AbortSignal): Promise<void> {
    await this.client.send(new HeadBucketCommand({ Bucket: this.bucket }), { abortSignal });
  }

  /** A stored photo or thumbnail, or null when the key is not one we issued or the object is gone. */
  async open(path: string): Promise<{ stream: Readable; bytes: number } | null> {
    if (!STORED_PATH_PATTERN.test(photoPathOf(path))) return null;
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
