import { createServer, type IncomingMessage, type Server, type ServerResponse } from 'node:http';
import type { AddressInfo } from 'node:net';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { fetchPhoto } from '../src/adapters/http-photo-fetcher.js';
import { PhotoError } from '../src/media/photo-error.js';

const PHOTO = Buffer.from('pretend these are the bytes of a photo');
const MAX_BYTES = 1000;

/** A stand-in for the API's /v1/media, and a second host nobody allowed. */
let api: Server;
let stranger: Server;
let apiOrigin: string;
let strangerOrigin: string;
let strangerHits = 0;

function listen(handler: (req: IncomingMessage, res: ServerResponse) => void): Promise<Server> {
  return new Promise((resolve) => {
    const server = createServer(handler);
    server.listen(0, '127.0.0.1', () => resolve(server));
  });
}

const originOf = (server: Server) => `http://127.0.0.1:${(server.address() as AddressInfo).port}`;

beforeAll(async () => {
  stranger = await listen((_req, res) => {
    strangerHits += 1;
    res.end(PHOTO);
  });
  strangerOrigin = originOf(stranger);

  api = await listen((req, res) => {
    switch (req.url) {
      case '/ok':
        return void res.end(PHOTO);
      case '/redirect-inside':
        return void res.writeHead(302, { location: '/ok' }).end();
      case '/redirect-outside':
        return void res.writeHead(302, { location: `${strangerOrigin}/ok` }).end();
      case '/redirect-forever':
        return void res.writeHead(302, { location: '/redirect-forever' }).end();
      case '/declared-too-big':
        return void res.writeHead(200, { 'content-length': String(MAX_BYTES + 1) }).end();
      case '/too-big':
        // No length announced: the size is only known by reading.
        res.writeHead(200);
        res.write(Buffer.alloc(MAX_BYTES));
        return void res.end(Buffer.alloc(MAX_BYTES));
      case '/never-finishes':
        res.writeHead(200);
        return void res.write(PHOTO);
      case '/overloaded':
        return void res.writeHead(503).end();
      default:
        return void res.writeHead(404).end();
    }
  });
  apiOrigin = originOf(api);
});

afterAll(async () => {
  for (const server of [api, stranger]) {
    server.closeAllConnections();
    await new Promise((resolve) => server.close(resolve));
  }
});

beforeEach(() => {
  strangerHits = 0;
});

function fetching(url: string, timeoutMs = 2000) {
  return fetchPhoto(url, { allowedOrigins: [apiOrigin], maxBytes: MAX_BYTES, timeoutMs });
}

async function failureOf(work: Promise<unknown>): Promise<PhotoError> {
  const error = await work.then(
    () => undefined,
    (thrown: unknown) => thrown,
  );
  expect(error).toBeInstanceOf(PhotoError);
  return error as PhotoError;
}

const reasonOf = async (work: Promise<unknown>) => (await failureOf(work)).reason;

describe('fetchPhoto', () => {
  it('downloads a photo from the allowed origin', async () => {
    expect(await fetching(`${apiOrigin}/ok`)).toEqual(PHOTO);
  });

  it('follows a redirect that stays on the allowed origin', async () => {
    expect(await fetching(`${apiOrigin}/redirect-inside`)).toEqual(PHOTO);
  });

  it('refuses another origin without ever calling it', async () => {
    expect(await reasonOf(fetching(`${strangerOrigin}/ok`))).toBe('origin_not_allowed');
    expect(strangerHits).toBe(0);
  });

  it('refuses a redirect that leaves the allowed origin, without following it', async () => {
    expect(await reasonOf(fetching(`${apiOrigin}/redirect-outside`))).toBe('origin_not_allowed');
    expect(strangerHits).toBe(0);
  });

  it.each([
    ['a file path', 'file:///etc/passwd'],
    ['the cloud metadata address', 'http://169.254.169.254/latest/meta-data/'],
    ['the allowed host on another port', 'http://127.0.0.1:1/ok'],
    ['something that is not a URL', 'not a url'],
  ])('refuses %s', async (_case, url) => {
    expect(await reasonOf(fetching(url))).toBe('origin_not_allowed');
  });

  it('gives up on a redirect loop', async () => {
    expect(await reasonOf(fetching(`${apiOrigin}/redirect-forever`))).toBe('unreachable');
  });

  it.each([
    ['announces a size over the limit', '/declared-too-big'],
    ['turns out to be over the limit while downloading', '/too-big'],
  ])('stops when the photo %s', async (_case, path) => {
    expect(await reasonOf(fetching(`${apiOrigin}${path}`))).toBe('too_large');
  });

  it('stops waiting for a download that never finishes', async () => {
    const started = Date.now();
    expect(await reasonOf(fetching(`${apiOrigin}/never-finishes`, 300))).toBe('timed_out');
    expect(Date.now() - started).toBeLessThan(2000);
  });

  it('reports a missing photo as unreachable', async () => {
    expect(await reasonOf(fetching(`${apiOrigin}/gone`))).toBe('unreachable');
  });
});

/**
 * The caller answers differently for the two: a failure that may pass is worth asking
 * again in a moment, one that will not is the end of it for this photo.
 */
describe('whether a failed download may pass', () => {
  it.each([
    ['a download that never finishes', () => fetching(`${apiOrigin}/never-finishes`, 300)],
    ['a server that answers 503', () => fetching(`${apiOrigin}/overloaded`)],
    [
      'a server that is not listening',
      () =>
        fetchPhoto('http://127.0.0.1:1/ok', {
          allowedOrigins: ['http://127.0.0.1:1'],
          maxBytes: MAX_BYTES,
          timeoutMs: 2000,
        }),
    ],
  ])('may pass: %s', async (_case, work) => {
    expect((await failureOf(work())).mayPass).toBe(true);
  });

  it.each([
    ['a photo that is not there (404)', () => fetching(`${apiOrigin}/gone`)],
    ['an address that is not allowed', () => fetching(`${strangerOrigin}/ok`)],
    ['a photo over the size limit', () => fetching(`${apiOrigin}/too-big`)],
    ['a redirect loop', () => fetching(`${apiOrigin}/redirect-forever`)],
  ])('will not pass: %s', async (_case, work) => {
    expect((await failureOf(work())).mayPass).toBe(false);
  });
});
