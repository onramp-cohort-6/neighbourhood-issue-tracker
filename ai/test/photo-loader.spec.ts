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
    // Without the query: a signed link to the same photo differs only there.
    const path = (req.url ?? '').split('?')[0] ?? '';
    const seen = (hits.get(path) ?? 0) + 1;
    hits.set(path, seen);
    if (path === '/photo' || path === '/other-photo') return void res.end(photo);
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

/** A loader that keeps what it re-encoded. `clock` is its time, so a test can move it. */
function keeping(reuse: { ttlMs?: number; maxBytes?: number } = {}, clock = { now: 0 }) {
  const loader = httpPhotoLoader({
    allowedOrigins: [origin],
    maxBytes: 100_000,
    timeoutMs: TIMEOUT_MS,
    reuse: { ttlMs: 300_000, maxBytes: 1_000_000, now: () => clock.now, ...reuse },
  });
  return { clock, ask: (...links: string[]) => loader(links.map((link) => origin + link)) };
}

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

describe('a photo that was re-encoded a moment ago', () => {
  it('is not downloaded again, whatever the signature of the new link', async () => {
    const { ask } = keeping();
    const [first] = await ask('/photo?exp=1&sig=first');
    const [again] = await ask('/photo?exp=2&sig=second');
    expect(hits.get('/photo')).toBe(1);
    expect(again?.equals(first as Buffer)).toBe(true);
  });

  it('is downloaded again after the time it is kept for', async () => {
    const { ask, clock } = keeping({ ttlMs: 60_000 });
    await ask('/photo');
    clock.now = 59_000;
    await ask('/photo');
    expect(hits.get('/photo')).toBe(1);
    clock.now = 61_000;
    await ask('/photo');
    expect(hits.get('/photo')).toBe(2);
  });

  it('is one download for two requests that arrive together', async () => {
    const { ask } = keeping();
    const [[one], [two]] = await Promise.all([ask('/photo?sig=a'), ask('/photo?sig=b')]);
    expect(hits.get('/photo')).toBe(1);
    expect(one?.equals(two as Buffer)).toBe(true);
  });

  it('is not kept when the download failed: the next request tries again', async () => {
    const { ask } = keeping();
    expect(await failureOf(ask('/slow-once'))).toBeInstanceOf(PhotoError);
    expect(await ask('/slow-once')).toHaveLength(1);
    expect(hits.get('/slow-once')).toBe(2);
    await ask('/slow-once');
    expect(hits.get('/slow-once')).toBe(2);
  });

  it('makes room by dropping the photo that was used longest ago', async () => {
    const [photo] = await keeping().ask('/photo');
    hits.clear();
    // Room for one photo and a half.
    const { ask } = keeping({ maxBytes: Math.floor((photo as Buffer).length * 1.5) });
    await ask('/photo');
    await ask('/other-photo');
    await ask('/other-photo');
    expect(hits.get('/other-photo')).toBe(1);
    await ask('/photo');
    expect(hits.get('/photo')).toBe(2);
  });

  it('is downloaded every time when nothing is kept', async () => {
    await load(['/photo']);
    await load(['/photo']);
    expect(hits.get('/photo')).toBe(2);
  });
});
