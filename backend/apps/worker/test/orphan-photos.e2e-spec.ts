import 'reflect-metadata';
import { HeadObjectCommand, PutObjectCommand, type S3Client } from '@aws-sdk/client-s3';
import { Test, type TestingModule } from '@nestjs/testing';
import {
  createPhotoBucketClient,
  eq,
  geoPoint,
  mainSchema,
  newId,
  newRefCode,
  thumbnailPathOf,
  type MainDb,
} from '@nit/db';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { ENV, type Env } from '../src/config/env.js';
import { InfraModule, MAIN_DB } from '../src/infra/infra.module.js';
import { OrphanPhotosService } from '../src/media/orphan-photos.service.js';
import { PhotoBucket } from '../src/media/photo-bucket.service.js';

const { report } = mainSchema;

// A folder no real photo uses, so the sweep never touches other photos.
const PREFIX = 'reports/2099/12/';

describe('Orphaned photo sweep (e2e)', () => {
  let moduleRef: TestingModule;
  let service: OrphanPhotosService;
  let mainDb: MainDb;
  let client: S3Client;
  let bucket: string;
  const reportId = newId('report');

  const put = (key: string) =>
    client.send(
      new PutObjectCommand({ Bucket: bucket, Key: key, Body: 'x', ContentType: 'image/jpeg' }),
    );
  const exists = (key: string) =>
    client.send(new HeadObjectCommand({ Bucket: bucket, Key: key })).then(
      () => true,
      () => false,
    );

  beforeAll(async () => {
    moduleRef = await Test.createTestingModule({
      imports: [InfraModule],
      providers: [OrphanPhotosService, PhotoBucket],
    }).compile();
    service = moduleRef.get(OrphanPhotosService);
    mainDb = moduleRef.get(MAIN_DB);
    const env = moduleRef.get<Env>(ENV);
    bucket = env.S3_BUCKET;
    client = createPhotoBucketClient({
      endpoint: env.S3_ENDPOINT,
      region: env.S3_REGION,
      accessKeyId: env.S3_ACCESS_KEY_ID,
      secretAccessKey: env.S3_SECRET_ACCESS_KEY,
    });
  });

  afterAll(async () => {
    await mainDb.delete(report).where(eq(report.id, reportId));
    client?.destroy();
    await moduleRef?.close();
  });

  it('deletes only old photos that no report or issue points to', async () => {
    const orphan = `${PREFIX}${newId('media')}.jpg`;
    const kept = `${PREFIX}${newId('media')}.jpg`;
    const lostThumbnail = thumbnailPathOf(`${PREFIX}${newId('media')}.png`);
    await Promise.all(
      [orphan, thumbnailPathOf(orphan), kept, thumbnailPathOf(kept), lostThumbnail].map(put),
    );
    await mainDb.insert(report).values({
      id: reportId,
      refCode: newRefCode(),
      deviceKey: `test-${reportId}`,
      municipalityId: 'mun_demo',
      location: geoPoint({ lat: 33.98, lng: 35.63 }),
      locale: 'en',
      photos: [{ path: kept, contentType: 'image/jpeg', bytes: 1 }],
    });

    // Just uploaded: inside the grace period, so nothing is touched.
    expect(await service.sweep({ prefixes: [PREFIX] })).toBe(0);
    expect(await exists(orphan)).toBe(true);

    // Treat everything as old enough: only the photo no report points to goes.
    const removed = await service.sweep({
      prefixes: [PREFIX],
      olderThan: new Date(Date.now() + 60_000),
    });
    expect(removed).toBe(1);
    expect(await exists(orphan)).toBe(false);
    expect(await exists(kept)).toBe(true);
    // Thumbnails follow their photo; one whose photo is already gone goes too.
    expect(await exists(thumbnailPathOf(orphan))).toBe(false);
    expect(await exists(lostThumbnail)).toBe(false);
    expect(await exists(thumbnailPathOf(kept))).toBe(true);

    await mainDb.delete(report).where(eq(report.id, reportId));
    await service.sweep({ prefixes: [PREFIX], olderThan: new Date(Date.now() + 60_000) });
    expect(await exists(kept)).toBe(false);
    expect(await exists(thumbnailPathOf(kept))).toBe(false);
  });
});
