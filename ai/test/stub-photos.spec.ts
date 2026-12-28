import { AI_ENDPOINTS } from '@nit/shared';
import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import sharp from 'sharp';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { httpPhotoLoader } from '../src/adapters/photo-loader.js';
import { StubEngine } from '../src/adapters/stub-engine.js';
import { buildApp } from '../src/app.js';
import { parseEnv } from '../src/config/env.js';
import { contractRoutes } from '../src/routes/contract-routes.js';

/** The stub with AI_STUB_CHECK_PHOTOS: what lets the link check notice an unreachable photo. */

const TOKEN = 'stub-photos-spec-token-0123456789';
const env = parseEnv({ CIVIC_AI_TOKEN: TOKEN, LOG_LEVEL: 'silent' });

let photos: Server;
let origin: string;
let hits = 0;

beforeAll(async () => {
  const jpeg = await sharp({ create: { width: 8, height: 8, channels: 3, background: '#888' } })
    .jpeg()
    .toBuffer();
  photos = createServer((_req, res) => {
    hits += 1;
    res.end(jpeg);
  });
  await new Promise<void>((resolve) => photos.listen(0, '127.0.0.1', resolve));
  origin = `http://127.0.0.1:${(photos.address() as AddressInfo).port}`;
});

afterAll(() => new Promise((resolve) => photos.close(resolve)));

beforeEach(() => {
  hits = 0;
});

/** The status of an analysis whose photo is on the photo server. */
async function analyse(engine: StubEngine): Promise<number> {
  const app = buildApp(env, { contractRoutes: contractRoutes(engine) });
  const response = await app.inject({
    method: 'POST',
    url: AI_ENDPOINTS.analyzeReport,
    headers: { authorization: `Bearer ${TOKEN}`, 'x-contract-version': '1' },
    payload: {
      reportId: 'rep_1',
      municipalityId: 'mun_1',
      description: 'A deep pothole',
      locale: 'en',
      photoUrls: [`${origin}/photo.jpg`],
      location: { lat: 33.98, lng: 35.63 },
    },
  });
  await app.close();
  return response.statusCode;
}

const loaderFor = (allowed: string) =>
  httpPhotoLoader({ allowedOrigins: [allowed], maxBytes: 100_000, timeoutMs: 2000 });

describe('the stub and the photos of a report', () => {
  it('downloads nothing by default', async () => {
    expect(await analyse(new StubEngine())).toBe(200);
    expect(hits).toBe(0);
  });

  it('downloads the photo when asked to check it', async () => {
    expect(await analyse(new StubEngine(loaderFor(origin)))).toBe(200);
    expect(hits).toBe(1);
  });

  it('refuses a report whose photo it may not download, as a model-backed service does', async () => {
    expect(await analyse(new StubEngine(loaderFor('http://localhost:3000')))).toBe(422);
    expect(hits).toBe(0);
  });
});
