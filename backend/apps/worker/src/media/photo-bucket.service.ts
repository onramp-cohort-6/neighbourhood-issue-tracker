import {
  DeleteObjectsCommand,
  GetObjectCommand,
  HeadObjectCommand,
  ListObjectsV2Command,
  NoSuchBucket,
  NoSuchKey,
  NotFound,
  PutObjectCommand,
  type S3Client,
} from '@aws-sdk/client-s3';
import { Inject, Injectable, Logger, type OnModuleDestroy } from '@nestjs/common';
import { createPhotoBucketClient } from '@nit/db';
import { ENV, type Env } from '../config/env.js';

const PAGE_SIZE = 1000;

export interface BucketObject {
  key: string;
  modifiedAt: Date;
}

/** The photo bucket, as the worker uses it: whole small files and page-by-page listings. */
@Injectable()
export class PhotoBucket implements OnModuleDestroy {
  private readonly logger = new Logger(PhotoBucket.name);
  private readonly client: S3Client;
  private readonly bucket: string;

  constructor(@Inject(ENV) env: Env) {
    this.bucket = env.S3_BUCKET;
    this.client = createPhotoBucketClient({
      endpoint: env.S3_ENDPOINT,
      region: env.S3_REGION,
      accessKeyId: env.S3_ACCESS_KEY_ID,
      secretAccessKey: env.S3_SECRET_ACCESS_KEY,
    });
  }

  onModuleDestroy(): void {
    this.client.destroy();
  }

  async exists(key: string): Promise<boolean> {
    try {
      await this.client.send(new HeadObjectCommand({ Bucket: this.bucket, Key: key }));
      return true;
    } catch (error) {
      if (error instanceof NotFound) return false;
      throw error;
    }
  }

  /** The object's bytes, or null when it is gone. */
  async read(key: string): Promise<Buffer | null> {
    try {
      const object = await this.client.send(
        new GetObjectCommand({ Bucket: this.bucket, Key: key }),
      );
      return object.Body ? Buffer.from(await object.Body.transformToByteArray()) : null;
    } catch (error) {
      if (error instanceof NoSuchKey) return null;
      throw error;
    }
  }

  async write(key: string, bytes: Buffer, contentType: string): Promise<void> {
    await this.client.send(
      new PutObjectCommand({
        Bucket: this.bucket,
        Key: key,
        Body: bytes,
        ContentType: contentType,
      }),
    );
  }

  async remove(keys: readonly string[]): Promise<void> {
    const result = await this.client.send(
      new DeleteObjectsCommand({
        Bucket: this.bucket,
        Delete: { Objects: keys.map((Key) => ({ Key })), Quiet: true },
      }),
    );
    const failed = result.Errors?.length ?? 0;
    if (failed > 0) throw new Error(`Could not delete ${failed} photo(s)`);
  }

  /**
   * Everything under a prefix, a page at a time, in key order. A bucket that does not
   * exist yet holds nothing: on the first start of an installation the worker's sweeps run
   * before the API has created it. Said in the log, since it is also what a wrong
   * S3_BUCKET looks like; reading and writing a photo still fail on it.
   */
  async *pages(prefix: string): AsyncGenerator<BucketObject[]> {
    let continuationToken: string | undefined;
    do {
      const list = new ListObjectsV2Command({
        Bucket: this.bucket,
        Prefix: prefix,
        ContinuationToken: continuationToken,
        MaxKeys: PAGE_SIZE,
      });
      const page = await this.client.send(list).catch((error: unknown) => {
        if (error instanceof NoSuchBucket) return null;
        throw error;
      });
      if (!page) {
        this.logger.warn(`The photo bucket "${this.bucket}" does not exist (yet): nothing listed`);
        return;
      }
      yield (page.Contents ?? []).flatMap(({ Key, LastModified }) =>
        Key && LastModified ? [{ key: Key, modifiedAt: LastModified }] : [],
      );
      continuationToken = page.IsTruncated ? page.NextContinuationToken : undefined;
    } while (continuationToken);
  }
}
