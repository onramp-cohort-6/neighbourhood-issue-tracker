/** The console as a client: residents and staff through the API, and the AI service directly. */
import { execFile } from 'node:child_process';
import { existsSync, readFileSync } from 'node:fs';
import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { promisify } from 'node:util';
import { Refused } from './api-forms.mjs';
import { AI_TOKEN, AI_URL, API_URL, BACKEND, MAIL_URL, ROOT, backendEnv } from './services.mjs';
import { demoMunicipality, main, shared, tenant } from './store.mjs';

const IMAGES = join(ROOT, 'ai', 'eval', 'images');
const DATASET = join(ROOT, 'ai', 'eval', 'datasets', 'classification-photos-v1.jsonl');

/**
 * Photos to test with: the TUNING pictures only. The held-out ones must not be seen by a
 * model before the final evaluation, so this tool does not even list them.
 */
export const samples = readFileSync(DATASET, 'utf8')
  .split('\n')
  .filter(Boolean)
  .map((line) => JSON.parse(line))
  .filter(({ split, image }) => split === 'tune' && image && existsSync(join(IMAGES, image)))
  .map(({ image, expected }) => ({
    image,
    label: expected.valid ? expected.category : 'not_an_issue',
  }));

export async function sampleBytes(image) {
  if (!samples.some((sample) => sample.image === image)) throw new Refused(`no sample ${image}`);
  return readFile(join(IMAGES, image));
}
export const sampleOf = (label) => samples.find((sample) => sample.label === label)?.image;

/** What the console asked the API: method, path, status and request ID of each call. */
export const apiCalls = [];

export async function api(method, path, { headers = {}, json, form } = {}) {
  const started = Date.now();
  const response = await fetch(`${API_URL}/v1${path}`, {
    method,
    headers: { ...headers, ...(json && { 'Content-Type': 'application/json' }) },
    body: json ? JSON.stringify(json) : form,
    signal: AbortSignal.timeout(25_000),
  });
  const type = response.headers.get('content-type') ?? '';
  // A photo is not text: its kind and its size say enough.
  const text = type.startsWith('image/')
    ? `[${type}, ${(await response.arrayBuffer()).byteLength} bytes]`
    : await response.text();
  let body = text;
  try {
    body = JSON.parse(text);
  } catch {
    // Not JSON: shown as it came.
  }
  const requestId = response.headers.get('x-request-id');
  const call = { method, path: `/v1${path}`, status: response.status, requestId };
  const ms = Date.now() - started;
  apiCalls.push({ ...call, at: started, ms });
  if (apiCalls.length > 1000) apiCalls.shift();
  const retryAfter = response.headers.get('retry-after');
  return { ...call, ok: response.ok, body, ms, retryAfter };
}

/** What the API says about itself: every route, as OpenAPI. */
export async function apiDocument() {
  const response = await fetch(`${API_URL}/v1/docs-json`, { signal: AbortSignal.timeout(8000) });
  if (!response.ok) throw new Error(`The API answered ${response.status} for its description.`);
  return response.json();
}

/** The same, for steps that cannot go on without an answer. */
export async function mustApi(...args) {
  const answer = await api(...args);
  if (!answer.ok) {
    throw new Error(`${args[0]} ${args[1]}: ${answer.status} ${JSON.stringify(answer.body)}`);
  }
  return answer.body;
}

let device = null;
export async function resident({ fresh = false } = {}) {
  if (!device || fresh) device = (await mustApi('POST', '/devices')).deviceId;
  return { 'X-Device-Id': device };
}

const tokens = new Map();
/** `fresh` signs in again: the API refused the token this console kept. */
export async function staff(role = 'manager', { fresh = false } = {}) {
  const known = tokens.get(role);
  if (!fresh && known && known.until > Date.now()) return known.headers;
  const { accessToken } = await mustApi('POST', '/auth/sign-in', {
    json: { email: `${role}@demo.test`, password: backendEnv.SEED_STAFF_PASSWORD },
  });
  const headers = { Authorization: `Bearer ${accessToken}` };
  tokens.set(role, { headers, until: Date.now() + 10 * 60_000 });
  return headers;
}

/** `photos`: names of samples, or data URLs of pictures chosen in the page. */
export async function formOf(fields, photos, field = 'photos') {
  const form = new FormData();
  for (const [name, value] of Object.entries(fields)) {
    if (value !== undefined && value !== '') form.append(name, String(value));
  }
  for (const [index, photo] of photos.entries()) {
    const upload = /^data:([\w/+.-]+);base64,(.*)$/s.exec(photo);
    const bytes = upload ? Buffer.from(upload[2], 'base64') : await sampleBytes(photo);
    const type = upload ? upload[1] : 'image/jpeg';
    form.append(field, new Blob([bytes], { type }), `photo-${index + 1}`);
  }
  return form;
}

export async function sendReport({ lat, lng, description, locale = 'en', photos, fresh = true }) {
  return api('POST', '/reports', {
    headers: await resident({ fresh }),
    form: await formOf({ lat, lng, description, locale }, photos),
  });
}

export async function moveIssue(issueId, action, { photos = [], note = 'Debug console' } = {}) {
  const headers = await staff();
  const { version } = await mustApi('GET', `/staff/issues/${issueId}`, { headers });
  if (action === 'resolve') {
    return api('POST', `/staff/issues/${issueId}/resolve`, {
      headers,
      form: await formOf({ note, version }, photos),
    });
  }
  return api('POST', `/staff/issues/${issueId}/status`, { headers, json: { to: action, version } });
}

export async function askAi(endpoint, body) {
  const started = Date.now();
  const response = await fetch(`${AI_URL}${endpoint}`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${AI_TOKEN}`,
      'X-Contract-Version': shared.AI_CONTRACT_VERSION,
    },
    body: JSON.stringify(body),
    signal: AbortSignal.timeout(25_000),
  });
  return {
    status: response.status,
    ms: Date.now() - started,
    body: await response.json().catch(() => null),
  };
}

/**
 * A place inside the demo municipality where a new report merges with nothing: the backend
 * looks for duplicates among the open issues within DUPLICATE_RADIUS_METERS, so twice that
 * from every open issue is clear. Closed issues do not count, or the area would fill up.
 */
export async function quietPlace() {
  const demo = await demoMunicipality();
  const clear = 2 * shared.DUPLICATE_RADIUS_METERS;
  for (let attempt = 0; attempt < 200; attempt += 1) {
    const lat = 33.962 + Math.random() * 0.036;
    const lng = 35.602 + Math.random() * 0.056;
    const [near] = await tenant(
      demo.id,
      `select 1 from issue
       where status in ('reported', 'acknowledged', 'in_progress')
         and ST_DWithin(location, ST_SetSRID(ST_MakePoint($1, $2), 4326)::geography, $3)
       limit 1`,
      [lng, lat, clear],
    );
    if (!near) return { lat: Number(lat.toFixed(6)), lng: Number(lng.toFixed(6)) };
  }
  throw new Error(
    `No place in the demo municipality is ${clear} m from every open issue. Resolve or reject some test issues (tab Reports), or type coordinates yourself.`,
  );
}

/**
 * Queues the weekly digest of one municipality now, with the backend's own command, as the
 * worker's schedule does on Mondays. The ID of the job.
 */
export async function queueDigest(municipalityId) {
  const command = ['apps/worker/dist/cli/enqueue-digest.js', municipalityId];
  const { stdout } = await promisify(execFile)(process.execPath, command, { cwd: BACKEND });
  return /\(job (\S+)\)/.exec(stdout)?.[1] ?? null;
}

const mailpit = async (path) => {
  const response = await fetch(`${MAIL_URL}/api/v1/${path}`, { signal: AbortSignal.timeout(3000) });
  return response.ok ? response.json() : null;
};

/** The newest email to an address, from Mailpit. Null: none yet, or no Mailpit to ask. */
export async function mailTo(address) {
  if (!MAIL_URL) return null;
  try {
    const found = await mailpit(`search?query=${encodeURIComponent(`to:${address}`)}`);
    const id = found?.messages?.[0]?.ID;
    const message = id ? await mailpit(`message/${id}`) : null;
    return message ? { subject: message.Subject, text: message.Text } : null;
  } catch {
    return null;
  }
}

/** How many emails Mailpit holds. Null: it does not answer. */
export async function mailsHeld() {
  try {
    return (await mailpit('messages?limit=1'))?.total ?? null;
  } catch {
    return null;
  }
}

/** In the sea: no municipality covers it. */
export const OUTSIDE = { lat: 34.05, lng: 35.3 };

export const reportRow = async (id) =>
  (await main('select * from report where id = $1', [id]))[0] ?? null;
