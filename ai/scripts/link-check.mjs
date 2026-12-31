#!/usr/bin/env node
/**
 * LINK CHECK: do the backend and the AI service really work together?
 *
 *   API_URL=http://localhost:3000 STAFF_PASSWORD=... \
 *   AI_LOG=ai.log WORKER_LOG=worker.log API_LOG=api.log node scripts/link-check.mjs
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
/** The backend's own way to start the weekly digest by hand. It reads backend/.env itself. */
const BACKEND = fileURLToPath(new URL('../../backend/', import.meta.url));
const QUEUE_DIGEST = 'apps/worker/dist/cli/enqueue-digest.js';

/** Inside the demo municipality, far from every seeded issue. */
const PLACE = { lat: '33.9645', lng: '35.6550' };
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
  },

  'a second report of it is compared and joins the issue': async () => {
    expectEqual('issue', await report('Another pothole, same place'), issueId);
    await answered('/match-duplicate');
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
