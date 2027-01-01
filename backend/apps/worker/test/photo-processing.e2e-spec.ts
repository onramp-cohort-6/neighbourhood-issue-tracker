import 'reflect-metadata';
import { Test, type TestingModule } from '@nestjs/testing';
import { newId, thumbnailPathOf } from '@nit/db';
import sharp from 'sharp';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { ENV, type Env } from '../src/config/env.js';
import { InfraModule } from '../src/infra/infra.module.js';
import { PhotoBucket } from '../src/media/photo-bucket.service.js';
import { PhotoProcessingService } from '../src/media/photo-processing.service.js';

// A folder no real photo uses, so the search never sees other photos.
const PREFIX = 'reports/2098/12/';

/** A photo as a phone writes it: with a position, and the orientation as a note. */
function phonePhoto(width: number, height: number, orientation = 1): Promise<Buffer> {
  return sharp({ create: { width, height, channels: 3, background: '#7a8b99' } })
    .jpeg()
    .withExif({ IFD0: { Make: 'TestPhone' }, IFD3: { GPSLatitudeRef: 'N' } })
    .withMetadata({ orientation })
    .toBuffer();
}

describe('Photo processing (e2e)', () => {
  let moduleRef: TestingModule;
  let service: PhotoProcessingService;
  let bucket: PhotoBucket;
  const paths: string[] = [];

  async function store(bytes: Buffer, extension = 'jpg'): Promise<string> {
    const path = `${PREFIX}${newId('media')}.${extension}`;
    paths.push(path);
    await bucket.write(path, bytes, 'image/jpeg');
    return path;
  }
  const read = async (key: string) => (await bucket.read(key)) as Buffer;

  beforeAll(async () => {
    moduleRef = await Test.createTestingModule({
      imports: [InfraModule],
      providers: [PhotoBucket, PhotoProcessingService],
    }).compile();
    service = moduleRef.get(PhotoProcessingService);
    bucket = moduleRef.get(PhotoBucket);
  });

  afterAll(async () => {
    if (paths.length > 0) await bucket.remove(paths.flatMap((p) => [p, thumbnailPathOf(p)]));
    await moduleRef?.close();
  });

  it('shrinks a large photo, turns it upright and adds a thumbnail', async () => {
    // Orientation 6: the pixels lie on their side, the photo is meant to be 3000 x 4000.
    const path = await store(await phonePhoto(4000, 3000, 6));

    expect(await service.process(path)).toBe('processed');

    const photo = await sharp(await read(path)).metadata();
    expect([photo.format, photo.width, photo.height]).toEqual(['jpeg', 1536, 2048]);
    expect(photo.exif).toBeUndefined();
    const thumbnail = await sharp(await read(thumbnailPathOf(path))).metadata();
    expect([thumbnail.format, thumbnail.width, thumbnail.height]).toEqual(['webp', 300, 400]);
  });

  it('removes the metadata of an older small photo without compressing it again', async () => {
    const original = await phonePhoto(800, 600);
    expect(original.includes('TestPhone')).toBe(true);
    const path = await store(original);

    expect(await service.process(path)).toBe('processed');

    const cleaned = await read(path);
    expect(cleaned.includes('TestPhone')).toBe(false);
    const pixels = (bytes: Buffer) => sharp(bytes).raw().toBuffer();
    expect((await pixels(cleaned)).equals(await pixels(original))).toBe(true);

    // A second run leaves both files alone.
    expect(await service.process(path)).toBe('already_done');
    expect((await read(path)).equals(cleaned)).toBe(true);
  });

  it('keeps a photo it cannot read, and does not try it again', async () => {
    const broken = Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10, 0x4a, 0x46]);
    const path = await store(broken);

    expect(await service.process(path)).toBe('unreadable');
    expect((await read(path)).equals(broken)).toBe(true);
    expect(await service.process(path)).toBe('already_done');
  });

  it('skips a photo that was deleted meanwhile', async () => {
    const path = `${PREFIX}${newId('media')}.png`;
    expect(await service.process(path)).toBe('gone');
    expect(await bucket.exists(thumbnailPathOf(path))).toBe(false);
  });

  it('finds the photos that have no thumbnail yet', async () => {
    const waiting = await store(await phonePhoto(50, 50));
    const found: string[] = [];
    for await (const page of service.findUnprocessed([PREFIX])) found.push(...page);
    expect(found).toEqual([waiting]);
  });

  it('finds nothing to do, and does not fail, while the photo bucket does not exist yet', async () => {
    // The very first start of a new installation: the worker's sweep runs before the API
    // has created the bucket.
    const env = { ...moduleRef.get<Env>(ENV), S3_BUCKET: `nit-not-created-${Date.now()}` };
    const early = new PhotoBucket(env);
    try {
      const batches: string[][] = [];
      for await (const batch of new PhotoProcessingService(early).findUnprocessed()) {
        batches.push(batch);
      }
      expect(batches).toEqual([]);
    } finally {
      early.onModuleDestroy();
    }
  });
});
