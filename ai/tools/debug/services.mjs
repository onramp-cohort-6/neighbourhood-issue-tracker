/** Starts, stops and restarts the AI service, the API and the worker, and keeps their logs. */
import { spawn } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { existsSync, readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { parseEnv, stripVTControlCharacters } from 'node:util';

const HERE = dirname(fileURLToPath(import.meta.url));
export const ROOT = join(HERE, '..', '..', '..');
export const BACKEND = join(ROOT, 'backend');
const AI = join(ROOT, 'ai');
const LOG_LINES = 2000;
const STOP_GRACE_MS = 12_000;

const readEnv = (file) => (existsSync(file) ? parseEnv(readFileSync(file, 'utf8')) : {});
export const backendEnv = readEnv(join(BACKEND, '.env'));
const aiEnv = readEnv(join(AI, '.env'));

export const API_URL = `http://localhost:${backendEnv.API_PORT || 3000}`;
export const AI_URL = `http://localhost:${aiEnv.AI_PORT || 8000}`;
export const AI_TOKEN = aiEnv.CIVIC_AI_TOKEN || 'dev-only-ai-token-change-me';
export const INGEST_KEY = randomBytes(24).toString('hex');

export const FEATURES = [
  'FEATURE_MATCH_DUPLICATE',
  'FEATURE_VERIFY_RESOLUTION',
  'FEATURE_SUGGEST_CATEGORY',
  'FEATURE_SUMMARIZE_DIGEST',
];

/**
 * How the AI service runs: with the real model when ai/.env holds a key and names a model
 * (Maroun's choice, 2026-12-28), with fixed rules otherwise. AI_PROVIDER in ai/.env is not
 * read here: the key decides, and the page can switch the model off.
 */
export const mode = {
  provider: aiEnv.OPENROUTER_API_KEY && aiEnv.OPENROUTER_MODEL ? 'openrouter' : 'stub',
  model: aiEnv.OPENROUTER_MODEL || null,
  embeddingModel: aiEnv.OPENROUTER_EMBEDDING_MODEL || null,
  hasKey: Boolean(aiEnv.OPENROUTER_API_KEY),
  /** Counted by the AI service in memory, so each restart starts again from zero. */
  budgetUsd: Number(process.env.DEBUG_BUDGET_USD ?? 0.5),
  features: Object.fromEntries(FEATURES.map((name) => [name, true])),
};

const DEFINITIONS = {
  ai: {
    cwd: AI,
    args: ['--env-file-if-exists=.env', 'dist/main.js'],
    env: () => ({
      AI_HOST: '127.0.0.1',
      CIVIC_AI_TOKEN: AI_TOKEN,
      AI_PROVIDER: mode.provider,
      AI_STUB_CHECK_PHOTOS: 'true',
      AI_DAILY_BUDGET_USD: String(mode.budgetUsd),
      PHOTO_ALLOWED_ORIGINS: backendEnv.PUBLIC_API_URL || API_URL,
      ...Object.fromEntries(FEATURES.map((name) => [name, String(mode.features[name])])),
    }),
  },
  api: {
    cwd: BACKEND,
    args: ['apps/api/dist/main.js'],
    // The console asks for a new device for every test, more than one address may have.
    env: () => ({ ...backendLink(), DEVICES_PER_ADDRESS_PER_HOUR: '0' }),
  },
  worker: { cwd: BACKEND, args: ['apps/worker/dist/main.js'], env: backendLink },
};
export const SERVICES = Object.keys(DEFINITIONS);

function backendLink() {
  return {
    CIVIC_AI_URL: AI_URL,
    CIVIC_AI_TOKEN: AI_TOKEN,
    NIT_DEBUG_LOG_CONTEXT: pathToFileURL(
      join(BACKEND, 'packages', 'logging', 'dist', 'log-context.js'),
    ).href,
  };
}

const running = new Map();
const exits = new Map();
export const logs = [];

/** The console asks /health every few seconds; those lines would bury the rest. */
let healthCheck = null;
function isHealthCheck(line) {
  const id = /"requestId":"([^"]+)"/.exec(line)?.[1];
  if (line.includes('"url":"/health"')) healthCheck = id;
  return id !== undefined && id === healthCheck;
}

function keep(service, chunk) {
  for (const raw of stripVTControlCharacters(String(chunk)).split('\n')) {
    if (raw.trim() && !isHealthCheck(raw)) logs.push({ at: Date.now(), service, line: raw });
  }
  if (logs.length > LOG_LINES) logs.splice(0, logs.length - LOG_LINES);
}

export function start(name, consoleUrl) {
  if (running.has(name)) return;
  const { cwd, args, env } = DEFINITIONS[name];
  const recorder = pathToFileURL(join(HERE, 'record-fetch.mjs')).href;
  const child = spawn(
    process.execPath,
    ['--max-old-space-size=256', '--import', recorder, ...args],
    {
      cwd,
      env: {
        ...process.env,
        NIT_DEBUG_URL: consoleUrl,
        NIT_DEBUG_KEY: INGEST_KEY,
        NIT_DEBUG_SERVICE: name,
        ...env(),
      },
      stdio: ['ignore', 'pipe', 'pipe'],
    },
  );
  child.startedAt = Date.now();
  running.set(name, child);
  exits.delete(name);
  child.stdout.on('data', (chunk) => keep(name, chunk));
  child.stderr.on('data', (chunk) => keep(name, chunk));
  child.once('exit', (code, signal) => {
    running.delete(name);
    exits.set(name, { code, signal, expected: Boolean(child.stopping) });
    keep(name, `[console] ${name} stopped (${signal ?? `code ${code}`})`);
  });
}

export async function stop(name) {
  const child = running.get(name);
  if (!child) return;
  child.stopping = true;
  const gone = new Promise((resolve) => child.once('exit', resolve));
  child.kill('SIGTERM');
  const forced = setTimeout(() => child.kill('SIGKILL'), STOP_GRACE_MS);
  await gone;
  clearTimeout(forced);
}

export function processState(name) {
  const child = running.get(name);
  return child
    ? { running: true, pid: child.pid, startedAt: child.startedAt }
    : { running: false, exit: exits.get(name) ?? null };
}
