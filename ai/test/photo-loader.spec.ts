import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import sharp from 'sharp';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { httpPhotoLoader } from '../src/adapters/photo-loader.js';
import { PhotoError } from '../src/media/photo-error.js';

/**
 * Plays the API's /v1/media on a bad day: `/slow-once` answers 503 the first time it is
 * asked and the photo after that, `/down` answers 503 every time.
 */
let media: Server;
let origin: string;
const hits = new Map<string, number>();

beforeAll(async () => {
  const photo = await sharp({ create: { width: 8, height: 8, channels: 3, background: '#888' } })
    .jpeg()
    .toBuffer();
  media = createServer((req, res) => {
    const path = req.url ?? '';
    const seen = (hits.get(path) ?? 0) + 1;
    hits.set(path, seen);
    if (path === '/photo') return void res.end(photo);
    if (path === '/slow-once' && seen > 1) return void res.end(photo);
    if (path === '/slow-once' || path === '/down') return void res.writeHead(503).end();
    if (path === '/not-a-photo') return void res.end('just text');
    res.writeHead(404).end();
  });
  await new Promise<void>((resolve) => media.listen(0, '127.0.0.1', resolve));
  origin = `http://127.0.0.1:${(media.address() as AddressInfo).port}`;
});

afterAll(async () => {
  media.closeAllConnections();
  await new Promise((resolve) => media.close(resolve));
});

beforeEach(() => hits.clear());

const TIMEOUT_MS = 2000;
const load = (paths: string[], retryBefore?: number) =>
  httpPhotoLoader({ allowedOrigins: [origin], maxBytes: 100_000, timeoutMs: TIMEOUT_MS })(
    paths.map((path) => origin + path),
    retryBefore === undefined ? undefined : { retryBefore },
  );

const failureOf = (work: Promise<unknown>) =>
  work.then(
    () => undefined,
    (thrown: unknown) => thrown as PhotoError,
  );

describe('a photo that could not be downloaded at first', () => {
  it('is asked for once more when there is time, and used', async () => {
    const photos = await load(['/slow-once'], Date.now() + 10_000);
    expect(photos).toHaveLength(1);
    expect(hits.get('/slow-once')).toBe(2);
  });

  it('is asked for twice at most', async () => {
    const failure = await failureOf(load(['/down'], Date.now() + 10_000));
    expect(failure).toBeInstanceOf(PhotoError);
    expect(hits.get('/down')).toBe(2);
  });

  it('is not asked for again when a second download could not end in time', async () => {
    // A second try may take the whole download limit; less than that is left.
    await failureOf(load(['/slow-once'], Date.now() + TIMEOUT_MS - 500));
    expect(hits.get('/slow-once')).toBe(1);
  });

  it('is not asked for again when the caller names no time to do it in', async () => {
    await failureOf(load(['/slow-once']));
    expect(hits.get('/slow-once')).toBe(1);
  });

  it('is not asked for again when the failure will not pass', async () => {
    await failureOf(load(['/gone', '/not-a-photo'], Date.now() + 10_000));
    expect(hits.get('/gone')).toBe(1);
    expect(hits.get('/not-a-photo')).toBe(1);
  });
});

describe('when no photo of a report can be used', () => {
  it('says the failure may pass when that is true of one of them', async () => {
    const failure = await failureOf(load(['/not-a-photo', '/down']));
    expect(failure?.mayPass).toBe(true);
  });

  it('says it will not pass when that is true of all of them', async () => {
    const failure = await failureOf(load(['/gone', '/not-a-photo']));
    expect(failure?.mayPass).toBe(false);
  });

  it('uses the photos that work and does not fail for the others', async () => {
    expect(await load(['/down', '/photo'])).toHaveLength(1);
  });
});
