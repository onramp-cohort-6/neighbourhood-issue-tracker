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
 *
 * The endpoints beyond contract v1 are each behind a switch. One that is off answers
 * 404, which passes and is reported as "off". One that is on must answer its
 * contract. The requests are chosen to need no model (a period with nothing in it,
 * photos that cannot be downloaded), except the category suggestion, which against a
 * model-backed service is one short paid call.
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
    // 422: the link is not one the service fetches from. 503: nothing answered there.
    const noPhoto = status === 422 || body?.error?.code === 'PHOTO_UNREACHABLE';
    if (noPhoto && !photoUrl) {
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

const mediaLink = (name) => `http://localhost:3000/v1/media/${name}.jpg`;
const title = { en: 'Pothole' };

/** An endpoint behind a switch: off (404) passes, on must answer what `expected` accepts. */
function feature(path, body, expected) {
  return async () => {
    const { status, body: answer } = await post(path, body, contract);
    if (status === 404) return 'off';
    if (status !== 200)
      throw new Error(`expected 200 or 404, got ${status} ${JSON.stringify(answer)}`);
    const note = expected(answer ?? {});
    if (!note) throw new Error(`unexpected answer: ${JSON.stringify(answer)}`);
    return `on, ${note}`;
  };
}

Object.assign(checks, {
  // Nothing happened in the period: the fixed text is answered and no model is asked.
  'the digest endpoint is off or writes a digest': feature(
    '/summarize-digest',
    {
      municipalityId: 'smoke',
      period: { from: '2026-01-05', to: '2026-01-11' },
      totals: { reported: 0, resolved: 0, open: 0, overdue: 0 },
      previous: null,
      medianHoursToResolve: null,
      byCategory: [],
      overdueIssues: [],
      hotspots: [],
    },
    (answer) => typeof answer.headline?.en === 'string' && 'a headline',
  ),

  // The only candidate is too far away: ruled out before any photo is downloaded.
  'the duplicate endpoint is off or rules out a distant issue': feature(
    '/match-duplicate',
    {
      report: { category: 'pothole', title, photoUrls: [mediaLink('smoke')] },
      candidates: [
        {
          issueId: 'smoke_far',
          category: 'pothole',
          title,
          photoUrls: [mediaLink('smoke-far')],
          distanceMeters: 5000,
          ageHours: 24,
          similarity: null,
        },
      ],
    },
    (answer) => answer.verdict === 'different' && answer.issueId === null && 'different',
  ),

  // The made-up photos cannot be downloaded: the answer is "cannot_tell", not an error.
  'the resolution endpoint is off or says it cannot tell': feature(
    '/verify-resolution',
    {
      category: 'pothole',
      title,
      beforePhotoUrls: [mediaLink('smoke-before')],
      afterPhotoUrls: [mediaLink('smoke-after')],
    },
    (answer) => answer.verdict === 'cannot_tell' && 'cannot_tell',
  ),

  'the suggestion endpoint is off or suggests a category': feature(
    '/suggest-category',
    { description: report.description, locale: 'en' },
    (answer) => answer.category === 'pothole' && 'pothole',
  ),
});

for (const [name, check] of Object.entries(checks)) {
  try {
    const note = await check();
    console.log(`ok      ${name}${note ? ` (${note})` : ''}`);
  } catch (error) {
    fail(`${name}: ${error instanceof Error ? error.message : error}`);
  }
}
console.log(`\n${base} passed the smoke test`);
