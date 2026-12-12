import type { INestApplication } from '@nestjs/common';
import { getQueueToken } from '@nestjs/bullmq';
import { eq, inArray, mainSchema, workspaceRoot, type MainDb } from '@nit/db';
import { QUEUES, REF_CODE_PATTERN, REPORT_PHOTO_MAX_BYTES } from '@nit/shared';
import type { Queue } from 'bullmq';
import { existsSync } from 'node:fs';
import { join } from 'node:path';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { deviceKey } from '../src/common/auth/device-id.js';
import { MAIN_DB } from '../src/infra/database/database.module.js';
import { MediaUrlSigner } from '../src/infra/storage/media-url-signer.js';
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
      .select({ id: report.id })
      .from(report)
      .where(inArray(report.deviceKey, keys));
    const queue = app.get<Queue>(getQueueToken(QUEUES.reportProcessing));
    await Promise.all(created.map(({ id }) => queue.remove(id)));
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
    for (const photo of stored?.photos ?? []) {
      expect(existsSync(join(workspaceRoot() as string, 'storage', photo.path))).toBe(true);
    }

    const queue = app.get<Queue>(getQueueToken(QUEUES.reportProcessing));
    const job = await queue.getJob(response.body.reportId);
    expect(job?.data).toEqual({ reportId: response.body.reportId });

    const quota = await request(http)
      .get('/v1/devices/me/report-quota')
      .set('X-Device-Id', deviceId)
      .expect(200);
    expect(quota.body.used).toBe(1);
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
    expect(first.body.items[0]).toMatchObject({ status: 'received', issueStatus: null });
  });

  it('serves a photo only through a valid, unexpired signed link', async () => {
    const created = await send(await newDevice(), INSIDE, [JPEG]).expect(202);
    const [stored] = await mainDb.select().from(report).where(eq(report.id, created.body.reportId));
    const path = stored?.photos[0]?.path as string;
    const signer = app.get(MediaUrlSigner);

    const ok = await request(http).get(signer.url(path)).expect(200);
    expect(ok.headers['content-type']).toBe('image/jpeg');
    expect(Buffer.compare(ok.body, JPEG)).toBe(0);

    const tampered = signer.url(path).replace(/sig=./, 'sig=X');
    await request(http).get(tampered).expect(404);
    const expired = signer.url(path, Date.now() - 2 * 3600_000);
    await request(http).get(expired).expect(404);
    await request(http).get(signer.url('reports/../../.env')).expect(404);
  });
});
