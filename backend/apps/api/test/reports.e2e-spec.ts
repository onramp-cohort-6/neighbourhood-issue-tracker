import type { INestApplication } from '@nestjs/common';
import { PutObjectCommand } from '@aws-sdk/client-s3';
import { getQueueToken } from '@nestjs/bullmq';
import {
  createPhotoBucketClient,
  eq,
  inArray,
  mainSchema,
  thumbnailPathOf,
  type MainDb,
} from '@nit/db';
import {
  CATEGORY_SUGGESTIONS_PER_MINUTE,
  FOLLOW_CONFIRMATIONS_PER_ADDRESS_PER_DAY,
  QUEUES,
  REF_CODE_PATTERN,
  REPORT_PHOTO_MAX_BYTES,
} from '@nit/shared';
import type { Queue } from 'bullmq';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { deviceKey } from '../src/common/auth/device-id.js';
import { ENV, type Env } from '../src/config/env.js';
import { MAIN_DB } from '../src/infra/database/database.module.js';
import { MediaUrlSigner } from '../src/infra/storage/media-url-signer.js';
import { PhotoStorage } from '../src/infra/storage/photo-storage.js';
import { ReportsRepository } from '../src/modules/reports/reports.repository.js';
import { startApp } from './support/app.js';

const { report } = mainSchema;

// Smallest byte sequences that are recognised as each image type.
const JPEG = Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10, 0x4a, 0x46, 0x49, 0x46]);
const PNG = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0]);
const INSIDE = { lat: '33.98', lng: '35.63' };
const OUTSIDE = { lat: '33.5', lng: '35.5' };

describe('Report intake (e2e)', () => {
  let app: INestApplication;
  let http: ReturnType<INestApplication['getHttpServer']>;
  let mainDb: MainDb;
  const devices: string[] = [];

  beforeAll(async () => {
    app = await startApp();
    http = app.getHttpServer();
    mainDb = app.get(MAIN_DB);
  });

  afterAll(async () => {
    // Nothing left behind for a worker to pick up later.
    const keys = devices.map(deviceKey);
    const created = await mainDb
      .select({ id: report.id, photos: report.photos })
      .from(report)
      .where(inArray(report.deviceKey, keys));
    const queue = app.get<Queue>(getQueueToken(QUEUES.reportProcessing));
    await Promise.all(created.map(({ id }) => queue.remove(id)));
    await app.get(PhotoStorage).remove(created.flatMap(({ photos }) => photos.map((p) => p.path)));
    await mainDb.delete(report).where(inArray(report.deviceKey, keys));
    await app.close();
  });

  async function newDevice(): Promise<string> {
    const response = await request(http).post('/v1/devices').expect(201);
    devices.push(response.body.deviceId);
    return response.body.deviceId;
  }

  function send(deviceId: string, fields: Record<string, string>, photos: Buffer[]) {
    const req = request(http).post('/v1/reports').set('X-Device-Id', deviceId);
    for (const [name, value] of Object.entries(fields)) req.field(name, value);
    photos.forEach((photo, i) => req.attach('photos', photo, `photo-${i}.jpg`));
    return req;
  }

  it('accepts a report, stores its photos and hands it to the worker', async () => {
    const deviceId = await newDevice();

    const response = await send(
      deviceId,
      { ...INSIDE, description: 'Pothole next to the bakery', locale: 'en' },
      [JPEG, PNG],
    ).expect(202);

    expect(response.body).toMatchObject({
      reportId: expect.stringMatching(/^rep_/),
      refCode: expect.stringMatching(REF_CODE_PATTERN),
      status: 'received',
      municipality: { id: 'mun_demo' },
    });
    const [stored] = await mainDb
      .select()
      .from(report)
      .where(eq(report.id, response.body.reportId));
    expect(stored).toMatchObject({
      municipalityId: 'mun_demo',
      description: 'Pothole next to the bakery',
      deviceKey: deviceKey(deviceId),
      status: 'received',
    });
    expect(stored?.photos.map((photo) => photo.contentType)).toEqual(['image/jpeg', 'image/png']);
    // In the bucket, under the key kept in the database.
    const storage = app.get(PhotoStorage);
    for (const photo of stored?.photos ?? []) {
      const object = await storage.open(photo.path);
      expect(object?.bytes).toBe(photo.bytes);
      object?.stream.destroy();
    }

    const queue = app.get<Queue>(getQueueToken(QUEUES.reportProcessing));
    const job = await queue.getJob(response.body.reportId);
    expect(job?.data).toEqual({
      reportId: response.body.reportId,
      requestId: response.headers['x-request-id'],
    });

    const quota = await request(http)
      .get('/v1/devices/me/report-quota')
      .set('X-Device-Id', deviceId)
      .expect(200);
    expect(quota.body.used).toBe(1);
  });

  it('removes the stored photos when the report cannot be saved', async () => {
    const storage = app.get(PhotoStorage);
    const save = vi.spyOn(storage, 'save');
    const insert = vi
      .spyOn(app.get(ReportsRepository), 'insert')
      .mockRejectedValueOnce(new Error('database down'));
    try {
      await send(await newDevice(), INSIDE, [JPEG, PNG]).expect(500);

      const saved = await Promise.all(save.mock.results.map((result) => result.value));
      expect(saved).toHaveLength(2);
      for (const photo of saved) expect(await storage.open(photo.path)).toBeNull();
    } finally {
      save.mockRestore();
      insert.mockRestore();
    }
  });

  it('puts a report outside every municipality straight into the unassigned pool', async () => {
    const response = await send(await newDevice(), OUTSIDE, [JPEG]).expect(202);

    expect(response.body).toMatchObject({ status: 'unassigned', municipality: null });
  });

  it('needs at least one photo', async () => {
    const response = await send(await newDevice(), INSIDE, []).expect(400);

    expect(response.body.error.details.fields).toContainEqual(
      expect.objectContaining({ path: 'photos', code: 'REQUIRED' }),
    );
  });

  it('refuses more than three photos with the limit', async () => {
    const response = await send(await newDevice(), INSIDE, [JPEG, JPEG, JPEG, JPEG]).expect(400);

    expect(response.body.error.details.fields[0]).toMatchObject({
      path: 'photos',
      code: 'TOO_BIG',
      params: { maximum: 3 },
    });
  });

  it('refuses a file that is not an image, whatever its name says', async () => {
    const response = await send(await newDevice(), INSIDE, [
      Buffer.from('<?php echo "hi"; ?>'),
    ]).expect(415);

    expect(response.body.error).toMatchObject({
      code: 'UNSUPPORTED_FILE_TYPE',
      details: { accepted: ['image/jpeg', 'image/png', 'image/webp'] },
    });
  });

  it('refuses a photo over the size limit', async () => {
    const huge = Buffer.concat([JPEG, Buffer.alloc(REPORT_PHOTO_MAX_BYTES)]);
    const response = await send(await newDevice(), INSIDE, [huge]).expect(413);

    expect(response.body.error).toMatchObject({
      code: 'FILE_TOO_LARGE',
      details: { maxBytes: REPORT_PHOTO_MAX_BYTES },
    });
  });

  it('validates the text fields with codes', async () => {
    const response = await send(await newDevice(), { lat: '200', lng: 'east' }, [JPEG]).expect(400);

    const fields = response.body.error.details.fields.map((f: { path: string; code: string }) => [
      f.path,
      f.code,
    ]);
    expect(fields).toEqual(
      expect.arrayContaining([
        ['lat', 'TOO_BIG'],
        ['lng', 'INVALID_TYPE'],
      ]),
    );
  });

  it('takes an address to follow the issue with, and refuses one that is not an email', async () => {
    const place = { lat: '33.98', lng: '35.63' };
    const bad = await send(await newDevice(), { ...place, followEmail: 'nobody' }, [JPEG]);
    expect(bad.status).toBe(400);
    expect(bad.body.error.details.fields[0]).toMatchObject({ path: 'followEmail' });

    const good = await send(await newDevice(), { ...place, followEmail: ' Lina@Example.org' }, [
      JPEG,
    ]).expect(202);
    const [row] = await mainDb
      .select({ followEmail: report.followEmail })
      .from(report)
      .where(eq(report.id, good.body.reportId as string));
    expect(row).toEqual({ followEmail: 'lina@example.org' });
    // The receipt never repeats the address.
    expect(JSON.stringify(good.body)).not.toContain('lina@');
  });

  it('drops an address that had its confirmation emails for the day, never the report', async () => {
    const env = app.get<Env>(ENV);
    const email = `busy-${Date.now().toString(36)}@example.org`;
    env.FOLLOW_CONFIRM_URL = 'https://app.test/confirm-follow?token={token}';
    const kept: (string | null)[] = [];
    try {
      for (let n = 0; n <= FOLLOW_CONFIRMATIONS_PER_ADDRESS_PER_DAY; n += 1) {
        const sent = await send(await newDevice(), { ...INSIDE, followEmail: email }, [JPEG]);
        expect(sent.status).toBe(202);
        const [row] = await mainDb
          .select({ followEmail: report.followEmail })
          .from(report)
          .where(eq(report.id, sent.body.reportId as string));
        kept.push(row!.followEmail);
      }
    } finally {
      env.FOLLOW_CONFIRM_URL = undefined;
    }
    const allowed = Array.from({ length: FOLLOW_CONFIRMATIONS_PER_ADDRESS_PER_DAY }, () => email);
    expect(kept).toEqual([...allowed, null]);
  });

  it('suggests a category from what the resident typed, a limited number of times a minute', async () => {
    const deviceId = await newDevice();
    const suggest = (description: string) =>
      request(http)
        .post('/v1/reports/category-suggestion')
        .set('X-Device-Id', deviceId)
        .send({ description, locale: 'en' });

    const found = await suggest('There is a deep pothole on our street').expect(200);
    expect(found.body).toMatchObject({ category: 'pothole' });
    expect(found.body.confidence).toBeGreaterThan(0);
    expect((await suggest('good morning everyone').expect(200)).body.category).toBeNull();

    const short = await suggest('a').expect(400);
    expect(short.body.error.code).toBe('VALIDATION_FAILED');
    await request(http)
      .post('/v1/reports/category-suggestion')
      .send({ description: 'pothole', locale: 'en' })
      .expect(401);

    // Two were counted above (the refused ones are not): the rest of the minute's allowance.
    for (let used = 2; used < CATEGORY_SUGGESTIONS_PER_MINUTE; used += 1) {
      await suggest('pothole').expect(200);
    }
    const limited = await suggest('pothole').expect(429);
    expect(limited.body.error.code).toBe('RATE_LIMITED');
    expect(Number(limited.headers['retry-after'])).toBeGreaterThan(0);

    // Suggestions never count against the daily report limit.
    const quota = await request(http)
      .get('/v1/devices/me/report-quota')
      .set('X-Device-Id', deviceId)
      .expect(200);
    expect(quota.body.used).toBe(0);
  });

  it('needs a device ID, and does not read the upload without one', async () => {
    const response = await request(http)
      .post('/v1/reports')
      .field('lat', INSIDE.lat)
      .field('lng', INSIDE.lng)
      .attach('photos', JPEG, 'a.jpg')
      .expect(401);
    expect(response.body.error.code).toBe('INVALID_DEVICE_ID');
  });

  it("lists only this device's reports, newest first, page by page", async () => {
    const deviceId = await newDevice();
    const sent: string[] = [];
    for (let i = 0; i < 3; i++) {
      sent.push((await send(deviceId, INSIDE, [JPEG]).expect(202)).body.reportId);
    }
    await send(await newDevice(), INSIDE, [JPEG]).expect(202);

    const first = await request(http)
      .get('/v1/reports/mine')
      .query({ limit: 2 })
      .set('X-Device-Id', deviceId)
      .expect(200);
    const second = await request(http)
      .get('/v1/reports/mine')
      .query({ limit: 2, cursor: first.body.nextCursor })
      .set('X-Device-Id', deviceId)
      .expect(200);

    expect(first.body.items.map((r: { reportId: string }) => r.reportId)).toEqual([
      sent[2],
      sent[1],
    ]);
    expect(second.body.items.map((r: { reportId: string }) => r.reportId)).toEqual([sent[0]]);
    expect(second.body.nextCursor).toBeNull();
    expect(first.body.items[0]).toMatchObject({
      status: 'received',
      issueStatus: null,
      issueId: null,
      title: null,
    });
  });

  it('stores a photo without the position and device its camera wrote in it', async () => {
    const exif = Buffer.from('Exif\0\0MM\0*\0\0\0\x08\0\0GPS 33.8938N 35.5018E', 'latin1');
    const withPosition = Buffer.concat([
      Buffer.from([0xff, 0xd8, 0xff, 0xe1, 0x00, exif.length + 2]),
      exif,
      Buffer.from([0xff, 0xdb, 0x00, 0x03, 0x01, 0xff, 0xda, 0x00, 0x02, 0x11, 0xff, 0xd9]),
    ]);

    const created = await send(await newDevice(), INSIDE, [withPosition]).expect(202);
    const [stored] = await mainDb.select().from(report).where(eq(report.id, created.body.reportId));
    const photo = stored!.photos[0]!;
    const served = await request(http).get(app.get(MediaUrlSigner).url(photo.path)).expect(200);

    expect(served.body.toString('latin1')).not.toContain('GPS');
    expect(served.body.length).toBe(withPosition.length - exif.length - 4);
    expect(photo.bytes).toBe(served.body.length);
  });

  it('serves a photo only through a valid, unexpired signed link', async () => {
    const created = await send(await newDevice(), INSIDE, [JPEG]).expect(202);
    const [stored] = await mainDb.select().from(report).where(eq(report.id, created.body.reportId));
    const path = stored?.photos[0]?.path as string;
    const signer = app.get(MediaUrlSigner);

    const ok = await request(http).get(signer.url(path)).expect(200);
    expect(ok.headers['content-type']).toBe('image/jpeg');
    expect(Buffer.compare(ok.body, JPEG)).toBe(0);

    // Change the signature's first character to a different one (replacing it with a
    // fixed letter leaves the link valid whenever the signature starts with that letter).
    const tampered = signer
      .url(path)
      .replace(/sig=(.)/, (_, first: string) => (first === 'A' ? 'sig=B' : 'sig=A'));
    await request(http).get(tampered).expect(404);
    const expired = signer.url(path, Date.now() - 2 * 3600_000);
    await request(http).get(expired).expect(404);
    await request(http).get(signer.url('reports/../../.env')).expect(404);
    // Signed, but no such object in the bucket.
    await request(http)
      .get(signer.url(`reports/2026/01/med_${'0'.repeat(26)}.jpg`))
      .expect(404);
  });

  it('serves the thumbnail once it exists, and the photo itself until then', async () => {
    const created = await send(await newDevice(), INSIDE, [JPEG]).expect(202);
    const [stored] = await mainDb.select().from(report).where(eq(report.id, created.body.reportId));
    const path = stored?.photos[0]?.path as string;
    const { thumbnailUrl } = app.get(MediaUrlSigner).links(path);
    const env = app.get<Env>(ENV);
    const client = createPhotoBucketClient({
      endpoint: env.S3_ENDPOINT,
      region: env.S3_REGION,
      accessKeyId: env.S3_ACCESS_KEY_ID,
      secretAccessKey: env.S3_SECRET_ACCESS_KEY,
    });
    const putThumbnail = (body: Buffer) =>
      client.send(
        new PutObjectCommand({ Bucket: env.S3_BUCKET, Key: thumbnailPathOf(path), Body: body }),
      );
    const expectPhoto = async () => {
      const standIn = await request(http).get(thumbnailUrl).expect(200);
      expect(standIn.headers['content-type']).toBe('image/jpeg');
      // Kept only briefly, so the browser asks again and gets the thumbnail.
      expect(standIn.headers['cache-control']).toBe('private, max-age=60');
      expect(Buffer.compare(standIn.body, JPEG)).toBe(0);
    };

    try {
      await expectPhoto();
      // Empty: the worker could not read the photo.
      await putThumbnail(Buffer.alloc(0));
      await expectPhoto();

      await putThumbnail(Buffer.from('small'));
      const thumbnail = await request(http).get(thumbnailUrl).expect(200);
      expect(thumbnail.headers['content-type']).toBe('image/webp');
      expect(thumbnail.headers['cache-control']).toContain('immutable');
      expect(thumbnail.body.toString()).toBe('small');

      await app.get(PhotoStorage).remove([path]);
      await request(http).get(thumbnailUrl).expect(404);
    } finally {
      client.destroy();
    }
  });
});
