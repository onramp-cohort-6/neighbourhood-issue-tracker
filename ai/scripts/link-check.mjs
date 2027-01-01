#!/usr/bin/env node
/**
 * LINK CHECK: do the backend and the AI service really work together?
 *
 *   API_URL=http://localhost:3000 STAFF_PASSWORD=... \
 *   AI_LOG=ai.log WORKER_LOG=worker.log API_LOG=api.log node scripts/link-check.mjs
 *
 * Optional: LINK_LAT and LINK_LNG (another place), and for a run with a model
 * EXPECT_MERGED_BY=ai and EXPECT_REPAIR_OPINION=1.
 *
 * Follows one problem from a resident's phone to a finished repair, through the running
 * API, worker and AI service, and exits 0 when the AI service answered every question the
 * backend asked on the way. For CI (.github/workflows/link.yml): the AI service runs without
 * a model, so it costs nothing. Needs a seeded database, the built worker (its command that
 * queues a digest) and nothing installed.
 *
 * Without the AI service the backend carries on with its own rules, and its answers look
 * much the same. So the answers alone prove nothing: the logs of the three programs do.
 */
import { execFile } from 'node:child_process';
import { readFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';

const api = (process.env.API_URL ?? 'http://localhost:3000').replace(/\/+$/, '');
const email = process.env.STAFF_EMAIL ?? 'manager@demo.test';
const password = process.env.STAFF_PASSWORD;
const { AI_LOG, WORKER_LOG, API_LOG } = process.env;
const WAIT_MS = 60_000;
/**
 * What only a model can do. Without one (CI) the AI service compares no photos: a second
 * report is merged by the backend's own rule, and a repair gets no opinion. For a run
 * with a model, set EXPECT_MERGED_BY=ai and EXPECT_REPAIR_OPINION=1.
 */
const MERGED_BY = process.env.EXPECT_MERGED_BY ?? 'rule';
const REPAIR_OPINION = process.env.EXPECT_REPAIR_OPINION === '1';
/** The backend's own way to start the weekly digest by hand. It reads backend/.env itself. */
const BACKEND = fileURLToPath(new URL('../../backend/', import.meta.url));
const QUEUE_DIGEST = 'apps/worker/dist/cli/enqueue-digest.js';

/**
 * Inside the demo municipality, far from every seeded issue. A database that other tests
 * have used may hold an open issue nearby, and the first report would then join it: give
 * another place with LINK_LAT and LINK_LNG.
 */
const PLACE = { lat: process.env.LINK_LAT ?? '33.9645', lng: process.env.LINK_LNG ?? '35.6550' };
/** A plain grey picture: the AI service has to be able to open it, not to see anything. */
const PHOTO = Buffer.from(
  '/9j/2wBDABsbGxscGx4hIR4qLSgtKj04MzM4PV1CR0JHQl2NWGdYWGdYjX2Xe3N7l33gsJycsOD/2c7Z////////////////2wBDARsbGxscGx4hIR4qLSgtKj04MzM4PV1CR0JHQl2NWGdYWGdYjX2Xe3N7l33gsJycsOD/2c7Z////////////////wgARCADwAPADASIAAhEBAxEB/8QAFQABAQAAAAAAAAAAAAAAAAAAAAL/xAAVAQEBAAAAAAAAAAAAAAAAAAAAAf/aAAwDAQACEAMQAAAAsQAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAB//xAAUEAEAAAAAAAAAAAAAAAAAAACQ/9oACAEBAAE/AGE//8QAFBEBAAAAAAAAAAAAAAAAAAAAcP/aAAgBAgEBPwBh/8QAFBEBAAAAAAAAAAAAAAAAAAAAcP/aAAgBAwEBPwBh/9k=',
  'base64',
);

function fail(message) {
  console.error(`FAILED: ${message}`);
  process.exit(1);
}

if (!password || !AI_LOG || !WORKER_LOG || !API_LOG) {
  fail('set STAFF_PASSWORD, AI_LOG, WORKER_LOG and API_LOG');
}

async function call(method, path, { headers = {}, json, form } = {}) {
  const response = await fetch(`${api}/v1${path}`, {
    method,
    headers: { ...headers, ...(json && { 'Content-Type': 'application/json' }) },
    body: json ? JSON.stringify(json) : form,
    signal: AbortSignal.timeout(25_000),
  });
  const text = await response.text();
  if (!response.ok) throw new Error(`${method} ${path}: status ${response.status} ${text}`);
  return JSON.parse(text);
}

/** Asks again until there is an answer, so nothing waits longer than it has to. */
async function until(what, ask) {
  const giveUpAt = Date.now() + WAIT_MS;
  for (;;) {
    const answer = await ask();
    if (answer) return answer;
    if (Date.now() > giveUpAt) throw new Error(`waited ${WAIT_MS / 1000} s for ${what}`);
    await new Promise((resolve) => setTimeout(resolve, 500));
  }
}

function expectEqual(what, actual, expected) {
  if (actual !== expected) {
    throw new Error(`${what}: expected ${JSON.stringify(expected)}, got ${JSON.stringify(actual)}`);
  }
}

function withPhoto(fields) {
  const form = new FormData();
  for (const [name, value] of Object.entries(fields)) form.append(name, String(value));
  form.append('photos', new Blob([PHOTO], { type: 'image/jpeg' }), 'photo.jpg');
  return form;
}

/** How the AI service answered each request, from its log: `/analyze-report` → [200, 200]. */
async function aiAnswers() {
  const urls = new Map();
  const answers = {};
  for (const line of (await readFile(AI_LOG, 'utf8')).split('\n')) {
    if (!line.startsWith('{')) continue;
    const entry = JSON.parse(line);
    if (entry.req) urls.set(entry.requestId, entry.req.url);
    const url = entry.res && urls.get(entry.requestId);
    if (url) (answers[url] ??= []).push(entry.res.statusCode);
  }
  return answers;
}

const answered = (endpoint) =>
  until(`the AI service to answer ${endpoint}`, async () => (await aiAnswers())[endpoint]);

let device;
let staff;
let municipalityId;
let issueId;

/** Sends a report and waits for the worker: the ID of the issue it became part of. */
async function report(description) {
  const form = withPhoto({ ...PLACE, description, locale: 'en' });
  const { reportId } = await call('POST', '/reports', { headers: device, form });
  return until('the worker to handle the report', async () => {
    const { items } = await call('GET', '/reports/mine', { headers: device });
    return items.find((item) => item.reportId === reportId)?.issueId;
  });
}

const issue = () => call('GET', `/staff/issues/${issueId}`, { headers: staff });

const steps = {
  'the API is ready': async () => {
    await until('the API', () => call('GET', '/health/ready').catch(() => null));
    device = { 'X-Device-Id': (await call('POST', '/devices')).deviceId };
    const signedIn = await call('POST', '/auth/sign-in', { json: { email, password } });
    staff = { Authorization: `Bearer ${signedIn.accessToken}` };
    municipalityId = signedIn.staff.municipalityId;
  },

  'a category is suggested while the resident types': async () => {
    const { category } = await call('POST', '/reports/category-suggestion', {
      headers: device,
      json: { description: 'Deep pothole in the middle of the road', locale: 'en' },
    });
    expectEqual('category', category, 'pothole');
    await answered('/suggest-category');
  },

  'a report becomes an issue, analysed and sent to a team': async () => {
    issueId = await report('Deep pothole in the middle of the road');
    const { category, needsReview, fieldRoleId } = await issue();
    // True when the analysis failed, for example because the photo could not be downloaded.
    expectEqual('needsReview', needsReview, false);
    expectEqual('category', category, 'pothole');
    if (!fieldRoleId) throw new Error('no team was chosen');
    await answered('/analyze-report');
    await answered('/match-field-role');
    // The worker translates what the resident wrote once the issue exists.
    await answered('/translate');
  },

  'a second report of it is compared and joins the issue': async () => {
    expectEqual('issue', await report('Another pothole, same place'), issueId);
    await answered('/match-duplicate');
    // Two things can merge a report: the verdict of the AI service, or the backend's own
    // rule (distance and category) for what the AI could not compare. Only the history
    // says which.
    const merged = (await issue()).history.find((entry) => entry.type === 'upvoted');
    expectEqual('what merged the report', merged?.matchedBy, MERGED_BY);
    if (MERGED_BY === 'ai') expectEqual('the verdict', merged?.ai?.verdict, 'same');
  },

  'the photos of the repair are checked': async () => {
    for (const to of ['acknowledged', 'in_progress']) {
      const { version } = await issue();
      await call('POST', `/staff/issues/${issueId}/status`, {
        headers: staff,
        json: { to, version },
      });
    }
    const { version } = await issue();
    await call('POST', `/staff/issues/${issueId}/resolve`, {
      headers: staff,
      form: withPhoto({ note: 'Filled', version }),
    });
    await answered('/verify-resolution');
    if (REPAIR_OPINION) {
      // Asked is not enough: the opinion has to reach the manager.
      const opinion = await until(
        'the opinion on the repair to be stored',
        async () => (await issue()).resolutionCheck,
      );
      if (!opinion.verdict) throw new Error('the opinion on the repair has no verdict');
      return;
    }
    // Without a model nobody looked at the photos: the AI service says so ("cannot tell",
    // confidence 0) and the worker must not show that as an opinion.
    await until('the worker to finish the check', async () =>
      /verification done in \d+ ms/.test(await readFile(WORKER_LOG, 'utf8')),
    );
    expectEqual('the opinion on the repair', (await issue()).resolutionCheck, null);
  },

  'the weekly digest is written in words': async () => {
    await promisify(execFile)(process.execPath, [QUEUE_DIGEST, municipalityId], { cwd: BACKEND });
    await answered('/summarize-digest');
    const digest = await until('the worker to store the digest', async () => {
      const { items } = await call('GET', '/staff/digests', { headers: staff });
      return items[0];
    });
    expectEqual('languages of the summary', Object.keys(digest.summary).sort().join(), 'ar,en,fr');
  },

  'every question got an answer the backend accepted': async () => {
    for (const [endpoint, statuses] of Object.entries(await aiAnswers())) {
      const refused = statuses.find((status) => status !== 200);
      if (refused) throw new Error(`the AI service answered ${refused} on ${endpoint}`);
    }
    for (const log of [WORKER_LOG, API_LOG]) {
      const failure = (await readFile(log, 'utf8')).match(/AI \/.* failed.*/)?.[0];
      if (failure) throw new Error(`${log}: ${failure}`);
    }
  },
};

for (const [name, step] of Object.entries(steps)) {
  try {
    await step();
    console.log(`ok      ${name}`);
  } catch (error) {
    fail(`${name}: ${error instanceof Error ? error.message : error}`);
  }
}
console.log('\nThe backend and the AI service work together');
