import 'reflect-metadata';
import {
  CreateBucketCommand,
  DeleteBucketCommand,
  DeleteObjectCommand,
  GetObjectCommand,
  PutObjectCommand,
  type S3Client,
} from '@aws-sdk/client-s3';
import { Test } from '@nestjs/testing';
import { createPhotoBucketClient, exportPhotos, importPhotos, thumbnailPathOf } from '@nit/db';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { ENV, type Env } from '../src/config/env.js';
import { InfraModule } from '../src/infra/infra.module.js';

const photo = `reports/2026/01/med_${'a'.repeat(26)}.jpg`;
const keys = [photo, thumbnailPathOf(photo), `resolutions/2026/02/med_${'b'.repeat(26)}.png`];

describe('Photo backup (e2e)', () => {
  // A bucket of its own: the real one is never read or changed.
  const bucket = `nit-backup-test-${Date.now()}`;
  let client: S3Client;
  let folder: string;

  const put = (key: string, body: string) =>
    client.send(new PutObjectCommand({ Bucket: bucket, Key: key, Body: body }));
  const remove = (key: string) =>
    client.send(new DeleteObjectCommand({ Bucket: bucket, Key: key }));

  beforeAll(async () => {
    const moduleRef = await Test.createTestingModule({ imports: [InfraModule] }).compile();
    const env = moduleRef.get<Env>(ENV);
    await moduleRef.close();
    client = createPhotoBucketClient({
      endpoint: env.S3_ENDPOINT,
      region: env.S3_REGION,
      accessKeyId: env.S3_ACCESS_KEY_ID,
      secretAccessKey: env.S3_SECRET_ACCESS_KEY,
    });
    folder = await mkdtemp(join(tmpdir(), 'nit-photos-'));
    await client.send(new CreateBucketCommand({ Bucket: bucket }));
    for (const key of [...keys, 'not-a-photo.txt']) await put(key, `first ${key}`);
  });

  afterAll(async () => {
    for (const key of [...keys, 'not-a-photo.txt']) await remove(key);
    await client.send(new DeleteBucketCommand({ Bucket: bucket }));
    client.destroy();
    await rm(folder, { recursive: true, force: true });
  });

  it('copies every photo once, then only what changed', async () => {
    expect(await exportPhotos(client, bucket, folder)).toEqual({ copied: 3, unchanged: 0 });
    expect(await exportPhotos(client, bucket, folder)).toEqual({ copied: 0, unchanged: 3 });

    await put(photo, 'resized');
    expect(await exportPhotos(client, bucket, folder)).toEqual({ copied: 1, unchanged: 2 });
    expect(await readFile(join(folder, photo), 'utf8')).toBe('resized');
  });

  it('puts missing photos back with their type, and leaves the others alone', async () => {
    await remove(photo);
    await writeFile(join(folder, 'notes.txt'), 'not a photo');

    expect(await importPhotos(client, bucket, folder)).toEqual({ copied: 1, unchanged: 2 });
    const restored = await client.send(new GetObjectCommand({ Bucket: bucket, Key: photo }));
    expect(restored.ContentType).toBe('image/jpeg');
    expect(await restored.Body!.transformToString()).toBe('resized');
  });
});
