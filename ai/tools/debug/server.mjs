#!/usr/bin/env node
/**
 * DEBUG CONSOLE: run the backend and the AI service together and look inside.
 *
 *   node ai/tools/debug/server.mjs          then open http://localhost:4400
 *   node ai/tools/debug/server.mjs --setup  the first time: builds, starts the databases, seeds
 *
 * Starts the AI service, the API and the worker itself, records what they say to each
 * other, and reads what they stored. Local development only: it listens on this machine
 * alone and shows residents' reports. Uses the real model when ai/.env holds an OpenRouter
 * key (each report then costs money, up to DEBUG_BUDGET_USD per start), fixed rules otherwise.
 *
 * The page has ten tabs: Gaps, Scenarios, Send a report, Reports, Calls, Ask the AI, Ask the
 * backend, Databases, Queues and Logs. "Ask the backend" lists every endpoint the API
 * describes at /v1/docs-json and calls the chosen one as nobody, a resident or a seeded
 * staff account. The sign-in happens here, so no token or device ID reaches the page.
 */
import { spawnSync } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { existsSync } from 'node:fs';
import { copyFile, readFile } from 'node:fs/promises';
import http from 'node:http';
import { createRequire } from 'node:module';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { gzipSync } from 'node:zlib';

const HERE = dirname(fileURLToPath(import.meta.url));
const ROOT = join(HERE, '..', '..', '..');
const PORT = Number(process.env.DEBUG_PORT ?? 4400);
const CONSOLE_URL = `http://127.0.0.1:${PORT}`;
const MAX_BODY = 40 * 1024 * 1024;

if (process.argv.includes('--setup')) await setup();
if (
  !existsSync(join(ROOT, 'backend', '.env')) ||
  !existsSync(join(ROOT, 'ai', 'dist', 'main.js'))
) {
  console.error('Not set up yet. Run: node ai/tools/debug/server.mjs --setup');
  process.exit(1);
}

const { Refused } = await import('./api-forms.mjs');
const services = await import('./services.mjs');
const store = await import('./store.mjs');
const backend = await import('./backend.mjs');
const { callsSeen, callTree, costUsd, record, recentReports, trace } = await import('./trace.mjs');
const { EXAMPLES, SCENARIOS, endpoints } = await import('./scenarios.mjs');
const { findGaps } = await import('./gaps.mjs');
const { askBackend, backendApi } = await import('./ask-backend.mjs');

async function setup() {
  const pnpm = (folder, ...args) => run(folder, 'corepack', 'pnpm', ...args);
  const env = join(ROOT, 'backend', '.env');
  if (!existsSync(env)) await copyFile(`${env}.example`, env);
  pnpm('backend', 'install', '--frozen-lockfile');
  // The API, the worker and every package they depend on, whichever those are. One after
  // another: all at once needs more memory than a small machine has.
  pnpm(
    'backend',
    '--workspace-concurrency=1',
    '--filter',
    '@nit/api...',
    '--filter',
    '@nit/worker...',
    'build',
  );
  pnpm('ai', 'install', '--frozen-lockfile');
  pnpm('ai', 'build');
  // The sample photos are not in git. This downloads the missing ones from Wikimedia Commons;
  // without them the page has nothing to send, but everything else works.
  if (spawnIn('ai', 'corepack', ['pnpm', 'eval:images']) !== 0) {
    console.error('\nNot every sample photo arrived. Run "pnpm eval:images" in ai/ again later.');
  }
  run('backend', 'docker', 'compose', 'up', '-d', '--wait');
  // The root scripts call pnpm themselves, which fails where only corepack has it.
  pnpm('backend', '--filter', '@nit/db', 'migrate');
  pnpm('backend', '--filter', '@nit/db', 'seed');
}

function spawnIn(folder, command, args) {
  console.log(`\n> ${folder}: ${command} ${args.join(' ')}`);
  const { status } = spawnSync(command, args, {
    cwd: join(ROOT, folder),
    stdio: 'inherit',
    env: { ...process.env, COREPACK_ENABLE_DOWNLOAD_PROMPT: '0' },
  });
  return status ?? 1;
}

/** A step the setup cannot go on without. */
function run(folder, command, ...args) {
  const status = spawnIn(folder, command, args);
  if (status !== 0) process.exit(status);
}

const probe = (url) =>
  fetch(url, { signal: AbortSignal.timeout(2500) }).then(
    async (response) => ({ ok: response.ok, body: await response.json().catch(() => null) }),
    (error) => ({ ok: false, body: error.cause?.code ?? error.name }),
  );

async function state() {
  const [api, ai, queues] = await Promise.all([
    probe(`${services.API_URL}/v1/health/ready`),
    probe(`${services.AI_URL}/health`),
    store.queueCounts().catch(() => null),
  ]);
  const worker = services.processState('worker');
  // An answer from the port is not enough: it can come from a program this console did not
  // start, whose calls it does not see and which it cannot stop.
  const own = (name, answer) => {
    const child = services.processState(name);
    if (child.running) return { ...child, healthy: answer.ok, detail: answer.body };
    const detail = answer.ok ? 'Another program answers on this port: stop it first' : answer.body;
    return { ...child, healthy: false, detail };
  };
  return {
    services: {
      ai: own('ai', ai),
      api: own('api', api),
      worker: { ...worker, healthy: worker.running && worker.ready },
    },
    mode: services.mode,
    queues,
    calls: callsSeen(),
    costUsd: costUsd(),
    run: scenarioRun,
    urls: {
      docs: `${services.API_URL}/v1/docs`,
      storage: 'http://localhost:9001',
      mail: services.MAIL_URL,
    },
  };
}

let scenarioRun = null;
/** One at a time: they share the services, and one of them stops the AI service. */
function runScenarios(ids) {
  if (scenarioRun?.running) throw new Refused('scenarios are already running');
  scenarioRun = { running: true, results: ids.map((id) => ({ id, state: 'waiting' })) };
  const { results } = scenarioRun;
  void (async () => {
    for (const result of results) {
      const { needsModel, run: play } = SCENARIOS[result.id];
      if (needsModel && services.mode.provider === 'stub') {
        Object.assign(result, { state: 'skipped', error: 'Needs a real model.' });
        continue;
      }
      result.state = 'running';
      const began = Date.now();
      try {
        const { checks, reportId } = await play({ consoleUrl: CONSOLE_URL });
        Object.assign(result, { checks, reportId });
        result.state = checks.every(({ ok }) => ok) ? 'passed' : 'failed';
      } catch (error) {
        Object.assign(result, { state: 'failed', error: error.message });
      }
      result.ms = Date.now() - began;
    }
    scenarioRun.running = false;
  })();
}

async function setMode({ provider, features }) {
  if (provider === 'openrouter' && !(services.mode.hasKey && services.mode.model)) {
    throw new Refused('ai/.env needs OPENROUTER_API_KEY and OPENROUTER_MODEL');
  }
  if (['stub', 'openrouter'].includes(provider)) services.mode.provider = provider;
  for (const name of services.FEATURES) {
    if (typeof features?.[name] === 'boolean') services.mode.features[name] = features[name];
  }
  await services.stop('ai');
  services.start('ai', CONSOLE_URL);
}

/** `{photo}` in an example body becomes a link to the newest photo in storage. */
async function askAi({ endpoint, body }) {
  if (!(endpoint in EXAMPLES)) throw new Refused(`no endpoint ${endpoint}`);
  let text = JSON.stringify(body);
  if (text.includes('{photo}')) {
    const [report] = await store.main(
      `select photos from report where device_key <> 'seed-device' order by created_at desc limit 1`,
    );
    if (!report) throw new Refused('No stored photo yet: send a report first.');
    text = text.replaceAll('{photo}', services.API_URL + store.photoPath(report.photos[0].path));
  }
  return { sent: JSON.parse(text), ...(await backend.askAi(endpoint, JSON.parse(text))) };
}

const UPLOADS_KEPT = 8;
const UPLOAD_MAX = 8 * 1024 * 1024;
const uploads = new Map();

/**
 * A picture chosen in "Ask the AI". The AI service takes links, not files, so the picture
 * stays here, in memory only, and the answer is the link the AI service downloads it from.
 */
function keepUpload({ photo }) {
  const found = /^data:(image\/(?:jpeg|png|webp));base64,(.*)$/s.exec(photo ?? '');
  if (!found) throw new Refused('A photo must be a JPEG, PNG or WebP file.');
  const bytes = Buffer.from(found[2], 'base64');
  if (bytes.length > UPLOAD_MAX) throw new Refused('A photo may be 8 MB at most.');
  const id = randomUUID();
  uploads.set(id, { bytes, type: found[1] });
  if (uploads.size > UPLOADS_KEPT) uploads.delete(uploads.keys().next().value);
  return { url: `${CONSOLE_URL}/photo?upload=${id}` };
}

const reads = {
  '/api/state': state,
  '/api/gaps': findGaps,
  '/api/reports': recentReports,
  '/api/trace': (query) => trace(query.get('id')),
  '/api/calls': () => callTree(),
  '/api/logs': () => services.logs,
  '/api/samples': () => backend.samples,
  '/api/place': () => backend.quietPlace(),
  '/api/endpoints': async () => {
    const seen = new Map(backend.apiCalls.map((call) => [`${call.method} ${call.path}`, call]));
    return (await endpoints()).map((route) => {
      const pattern = new RegExp(`^${route.path.replace(/\{[^}]+\}/g, '[^/?]+')}(\\?.*)?$`);
      const last = [...seen.values()].findLast(
        (call) => call.method === route.method && pattern.test(call.path),
      );
      return { ...route, last: last?.status ?? null };
    });
  },
  '/api/backend': backendApi,
  '/api/examples': () => ({
    examples: EXAMPLES,
    categories: store.shared.ISSUE_CATEGORIES,
    photoBase: CONSOLE_URL,
  }),
  '/api/scenarios': () =>
    Object.entries(SCENARIOS).map(([id, { title, about, paid, needsModel }]) => ({
      id,
      title,
      about,
      paid: Boolean(paid),
      needsModel: Boolean(needsModel),
    })),
  '/api/databases': async () => {
    const names = ['main', ...(await store.municipalities()).map(({ id }) => id)];
    return Promise.all(names.map(async (db) => ({ db, tables: await store.tables(db) })));
  },
  '/api/rows': (query) =>
    store.rows(
      query.get('db'),
      query.get('table'),
      Math.min(Number(query.get('limit')) || 50, 500),
    ),
  '/api/jobs': (query) => store.jobs(query.get('queue')),
};

const writes = {
  '/api/service': async ({ name, action }) => {
    if (!services.SERVICES.includes(name)) throw new Refused(`no service ${name}`);
    if (action !== 'start') await services.stop(name);
    if (action !== 'stop') services.start(name, CONSOLE_URL);
  },
  '/api/mode': setMode,
  '/api/report': (body) => backend.sendReport(body),
  '/api/move': ({ issueId, action, photos }) => backend.moveIssue(issueId, action, { photos }),
  '/api/ask': askAi,
  '/api/ask-photo': keepUpload,
  '/api/backend': askBackend,
  '/api/run': ({ ids }) => {
    const known = ids.filter((id) => id in SCENARIOS);
    runScenarios(known);
  },
};

const FILES = {
  '/': ['index.html', 'text/html'],
  '/app.js': ['app.js', 'text/javascript'],
  '/style.css': ['style.css', 'text/css'],
};

async function readBody(request) {
  const chunks = [];
  let size = 0;
  for await (const chunk of request) {
    size += chunk.length;
    if (size > MAX_BODY) throw new Refused('body too large');
    chunks.push(chunk);
  }
  return JSON.parse(Buffer.concat(chunks).toString('utf8') || '{}');
}

/** A photo never changes under its name, so the browser may keep it. Nothing else is kept. */
const KEEP_PHOTO = 'private, max-age=86400, immutable';

function send(response, status, body, type = 'application/json', cache = 'no-store') {
  let bytes = type === 'application/json' ? JSON.stringify(body ?? null) : body;
  const headers = {
    'Content-Type': `${type}; charset=utf-8`,
    'Cache-Control': cache,
    'Content-Security-Policy': "default-src 'self'; img-src 'self' data:",
    'X-Content-Type-Options': 'nosniff',
  };
  // The page is often read through a forwarded port, which is slow: text travels compressed.
  if (response.gzip && !type.startsWith('image/') && bytes.length > 1024) {
    bytes = gzipSync(bytes);
    headers['Content-Encoding'] = 'gzip';
  }
  response.writeHead(status, headers);
  response.end(bytes);
}

const THUMBNAILS_KEPT = 300;
const thumbnails = new Map();
let resizing = Promise.resolve();

/**
 * A photo as the page shows it in a list: about 10 KB instead of several hundred. Made once
 * and one at a time, so a page of twenty photos does not take the machine's memory.
 */
function thumbnail(key, load) {
  if (!thumbnails.has(key)) {
    // The AI service's own image library, from its node_modules.
    const sharp = createRequire(join(ROOT, 'ai', 'package.json'))('sharp');
    const made = resizing.then(async () =>
      sharp(await load())
        .rotate()
        .resize({ width: 220, height: 165, fit: 'cover' })
        .jpeg({ quality: 70 })
        .toBuffer(),
    );
    resizing = made.catch(() => {});
    made.catch(() => thumbnails.delete(key));
    thumbnails.set(key, made);
    if (thumbnails.size > THUMBNAILS_KEPT) thumbnails.delete(thumbnails.keys().next().value);
  }
  return thumbnails.get(key);
}

/** `size=small` asks for the thumbnail; without it the photo is sent as it is stored. */
async function sendPhoto(response, query) {
  const sample = query.get('sample');
  const upload = query.get('upload');
  const path = query.get('path');
  const load = async () => {
    if (sample) return { bytes: await backend.sampleBytes(sample), type: 'image/jpeg' };
    if (upload) {
      if (!uploads.has(upload)) throw new Error('not kept');
      return uploads.get(upload);
    }
    const photo = await fetch(services.API_URL + store.photoPath(path));
    if (!photo.ok) throw new Error('not stored');
    return {
      bytes: Buffer.from(await photo.arrayBuffer()),
      type: photo.headers.get('content-type'),
    };
  };
  try {
    if (query.get('size') !== 'small') {
      const { bytes, type } = await load();
      return send(response, 200, bytes, type, KEEP_PHOTO);
    }
    const key = sample ? `sample:${sample}` : upload ? `upload:${upload}` : `stored:${path}`;
    const small = await thumbnail(key, async () => (await load()).bytes);
    return send(response, 200, small, 'image/jpeg', KEEP_PHOTO);
  } catch {
    return send(response, 404, { error: 'This photo is not in storage.' });
  }
}

const server = http.createServer(async (request, response) => {
  response.gzip = /\bgzip\b/.test(request.headers['accept-encoding'] ?? '');
  // A target such as "//" does not parse. Nothing in this handler may throw outside a try:
  // an unhandled error would stop the console and the three services with it.
  let url;
  try {
    url = new URL(request.url, CONSOLE_URL);
  } catch {
    return send(response, 400, { error: 'This address cannot be read.' });
  }
  try {
    if (url.pathname === '/ingest') {
      if (request.headers['x-debug-key'] !== services.INGEST_KEY) return send(response, 403);
      record(await readBody(request));
      return send(response, 200);
    }
    // Only a page opened from this machine may ask. The name check stops a web site that
    // points its own name here; the header check stops one that posts a form.
    const host = (request.headers.host ?? '').replace(/:\d+$/, '');
    if (!['localhost', '127.0.0.1'].includes(host)) return send(response, 403);
    if (request.method === 'POST') {
      if (request.headers['x-debug-console'] !== '1') return send(response, 403);
      const write = writes[url.pathname];
      if (!write) return send(response, 404);
      return send(response, 200, await write(await readBody(request)));
    }
    if (url.pathname === '/photo') return await sendPhoto(response, url.searchParams);
    if (FILES[url.pathname]) {
      const [file, type] = FILES[url.pathname];
      return send(response, 200, await readFile(join(HERE, 'public', file)), type);
    }
    const read = reads[url.pathname];
    return read ? send(response, 200, await read(url.searchParams)) : send(response, 404);
  } catch (error) {
    // What the page asked wrongly is its own mistake (400), not a failure of the console.
    const status = error instanceof SyntaxError ? 400 : (error.status ?? 500);
    return send(response, status, { error: error.message || error.code || String(error) });
  }
});

let closing = false;
async function close() {
  if (closing) return;
  closing = true;
  await Promise.all(services.SERVICES.map((name) => services.stop(name)));
  process.exit(0);
}
process.on('SIGINT', close);
process.on('SIGTERM', close);

server.listen(PORT, '127.0.0.1', () => {
  for (const name of services.SERVICES) services.start(name, CONSOLE_URL);
  const { provider, model, budgetUsd } = services.mode;
  const how =
    provider === 'stub'
      ? 'ai/.env has no key or names no model, so no model and no cost'
      : `real model ${model}, at most $${budgetUsd} while this console runs`;
  console.log(`Debug console on http://localhost:${PORT} (${how}; stop it with Ctrl+C)`);
  if (backend.samples.length === 0) {
    console.error('No sample photos in ai/eval/images. Run "pnpm eval:images" in ai/, or --setup.');
  }
});
