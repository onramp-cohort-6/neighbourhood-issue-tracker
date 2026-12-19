#!/usr/bin/env node
/**
 * SMOKE TEST: is a running AI service alive and answering the contract?
 *
 *   CIVIC_AI_TOKEN=... node scripts/smoke.mjs            # http://localhost:8000
 *   AI_URL=http://ai:8000 CIVIC_AI_TOKEN=... node scripts/smoke.mjs
 *
 * Exits 0 when every check passes and 1 when one fails. Needs nothing installed.
 *
 * Against the stub (AI_PROVIDER=stub) it costs nothing. Against a model-backed
 * service the analysis check is a real, paid call and needs SMOKE_PHOTO_URL to be a
 * photo that service is allowed to download; without one it is skipped.
 */
const base = (process.env.AI_URL ?? 'http://localhost:8000').replace(/\/+$/, '');
const token = process.env.CIVIC_AI_TOKEN;
const photoUrl = process.env.SMOKE_PHOTO_URL;
const WAIT_FOR_START_MS = 30_000;

function fail(message) {
  console.error(`FAILED: ${message}`);
  process.exit(1);
}

if (!token) fail('set CIVIC_AI_TOKEN to the token the service was started with');

async function post(path, body, headers = {}) {
  const response = await fetch(`${base}${path}`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', ...headers },
    body: JSON.stringify(body),
    signal: AbortSignal.timeout(25_000),
  });
  return { status: response.status, body: await response.json().catch(() => null) };
}

const contract = { Authorization: `Bearer ${token}`, 'X-Contract-Version': '1' };
const report = {
  reportId: 'smoke',
  municipalityId: 'smoke',
  description: 'There is a large pothole in front of the school',
  locale: 'en',
  photoUrls: [photoUrl ?? 'http://localhost:3000/v1/media/smoke.jpg'],
  location: { lat: 33.89, lng: 35.5 },
};

const checks = {
  // A container needs a moment to start: ask until it answers, not for a fixed time.
  'the service is up (/health)': async () => {
    const giveUpAt = Date.now() + WAIT_FOR_START_MS;
    for (;;) {
      const up = await fetch(`${base}/health`, { signal: AbortSignal.timeout(2000) })
        .then((response) => response.ok)
        .catch(() => false);
      if (up) return;
      if (Date.now() > giveUpAt) throw new Error(`no answer from ${base}/health`);
      await new Promise((resolve) => setTimeout(resolve, 500));
    }
  },

  'a request without the token is refused': async () => {
    const { status } = await post('/analyze-report', report, { 'X-Contract-Version': '1' });
    if (status !== 401) throw new Error(`expected 401, got ${status}`);
  },

  'a request for another contract version is refused': async () => {
    const { status } = await post('/analyze-report', report, {
      ...contract,
      'X-Contract-Version': '999',
    });
    if (status !== 400) throw new Error(`expected 400, got ${status}`);
  },

  // Settled by the team's own category list, so no model is called in any mode.
  'routing returns the team that handles the category': async () => {
    const { status, body } = await post(
      '/match-field-role',
      {
        issue: { category: 'pothole', title: { en: 'Pothole' }, description: null },
        roles: [
          {
            id: 'smoke_roads',
            name: { en: 'Roads' },
            description: { en: 'Road repairs' },
            categories: ['pothole'],
          },
        ],
      },
      contract,
    );
    if (status !== 200 || body?.fieldRoleId !== 'smoke_roads') {
      throw new Error(`expected 200 with smoke_roads, got ${status} ${JSON.stringify(body)}`);
    }
  },

  'a report is analysed': async () => {
    const { status, body } = await post('/analyze-report', report, contract);
    if (status === 422 && !photoUrl) {
      // A model-backed service could not download the made-up photo link.
      return 'skipped: set SMOKE_PHOTO_URL to check the analysis of a model-backed service';
    }
    if (status !== 200) throw new Error(`expected 200, got ${status} ${JSON.stringify(body)}`);
    if (typeof body?.valid !== 'boolean' || typeof body?.category !== 'string' || !body?.title) {
      throw new Error(`the answer is not an analysis: ${JSON.stringify(body)}`);
    }
    return `category ${body.category}`;
  },
};

for (const [name, check] of Object.entries(checks)) {
  try {
    const note = await check();
    console.log(`ok      ${name}${note ? ` (${note})` : ''}`);
  } catch (error) {
    fail(`${name}: ${error instanceof Error ? error.message : error}`);
  }
}
console.log(`\n${base} passed the smoke test`);
