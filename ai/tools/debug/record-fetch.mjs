/**
 * THE RECORDER, loaded into the API, the worker and the AI service with `node --import`.
 *
 * Every HTTP call a service makes with fetch() is reported to the debug console: what was
 * sent, what came back, how long it took. The services themselves are not changed.
 *
 *   worker, API  -> AI service     the contract, as it really travels
 *   AI service   -> API            photo downloads
 *   AI service   -> OpenRouter     the prompt, the schema and the model's raw answer
 *
 * A call is tied to the work that caused it, never guessed by time: the worker's job and
 * request IDs come from its own log context, and a header of our own carries the call's ID
 * to the AI service. Keys and tokens are masked and photos cut out before anything is sent.
 */
import { AsyncLocalStorage } from 'node:async_hooks';
import { randomUUID } from 'node:crypto';
import http from 'node:http';
import { shorten } from './shorten.mjs';

const { NIT_DEBUG_URL, NIT_DEBUG_KEY, NIT_DEBUG_SERVICE, NIT_DEBUG_LOG_CONTEXT } = process.env;
const PARENT_HEADER = 'x-nit-debug-call';
const SECRET_HEADERS = new Set(['authorization', 'cookie', 'x-device-id']);

const realFetch = globalThis.fetch;
const inbound = new AsyncLocalStorage();
// The same file the service imports, so it is the same module and the same storage.
const { currentLogContext } = NIT_DEBUG_LOG_CONTEXT
  ? await import(NIT_DEBUG_LOG_CONTEXT)
  : { currentLogContext: () => ({}) };

const emit = http.Server.prototype.emit;
http.Server.prototype.emit = function (event, ...args) {
  if (event !== 'request') return emit.call(this, event, ...args);
  return inbound.run(args[0].headers[PARENT_HEADER], () => emit.call(this, event, ...args));
};

function headersOf(headers) {
  return Object.fromEntries(
    [...new Headers(headers)]
      .filter(([name]) => name !== PARENT_HEADER)
      .map(([name, value]) => [name, SECRET_HEADERS.has(name) ? '(hidden)' : value]),
  );
}

function report(call) {
  // Losing a record must never disturb the service.
  realFetch(`${NIT_DEBUG_URL}/ingest`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'X-Debug-Key': NIT_DEBUG_KEY },
    body: JSON.stringify(call),
    signal: AbortSignal.timeout(3000),
  }).catch(() => {});
}

async function answerOf(response) {
  const type = response.headers.get('content-type') ?? '';
  if (!type.includes('json') && !type.startsWith('text/')) {
    return `[${type || 'unknown type'}, ${response.headers.get('content-length') ?? '?'} bytes]`;
  }
  const text = await response.clone().text();
  try {
    return shorten(JSON.parse(text));
  } catch {
    return shorten(text);
  }
}

globalThis.fetch = async function (input, init = {}) {
  const url = String(input instanceof Request ? input.url : input);
  const toModel = url.startsWith('https://openrouter.ai/');
  const call = {
    id: randomUUID(),
    parentId: inbound.getStore() ?? null,
    from: NIT_DEBUG_SERVICE,
    method: init.method ?? 'GET',
    url,
    ...currentLogContext(),
    startedAt: Date.now(),
    requestHeaders: headersOf(init.headers),
    request: null,
  };
  try {
    call.request = typeof init.body === 'string' ? shorten(JSON.parse(init.body)) : null;
  } catch {
    call.request = shorten(init.body);
  }
  // Our header goes to our own services only, never to the outside.
  const headers = new Headers(init.headers);
  if (!toModel) headers.set(PARENT_HEADER, call.id);
  try {
    const response = await realFetch(input, { ...init, headers });
    call.status = response.status;
    answerOf(response)
      .catch((error) => `[the answer could not be read: ${error.name}]`)
      .then((body) => report({ ...call, response: body, ms: Date.now() - call.startedAt }));
    return response;
  } catch (error) {
    report({ ...call, error: error.cause?.code ?? error.name, ms: Date.now() - call.startedAt });
    throw error;
  }
};

// A console that was killed cannot stop its services, so they stop themselves.
const parent = process.ppid;
setInterval(() => process.ppid !== parent && process.kill(process.pid, 'SIGTERM'), 2000).unref();
