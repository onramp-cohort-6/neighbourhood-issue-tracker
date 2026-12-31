/**
 * One call to any endpoint of the API, for the tab "Ask the backend".
 *
 * The page says who to call as; the sign-in happens here. No token, password or device ID
 * goes to the page or into the recorded calls: they are replaced by "(hidden)" on the way.
 */
import { randomUUID } from 'node:crypto';
import {
  Refused,
  addressOf,
  describeApi,
  hideSecrets,
  keptCredentialRefused,
} from './api-forms.mjs';
import { api, apiDocument, formOf, resident, staff } from './backend.mjs';
import { API_URL } from './services.mjs';
import { shorten } from './shorten.mjs';
import { record } from './trace.mjs';

/** The accounts the seed creates, each `<name>@demo.test` with SEED_STAFF_PASSWORD. */
const ACCOUNTS = ['manager', 'roads', 'viewer', 'admin'];
const CALLERS = ['nobody', 'resident', ...ACCOUNTS];

let described = null;
/** Read from the API each time the tab opens, so a new endpoint is there without a change here. */
export async function backendApi() {
  described = describeApi(await apiDocument());
  return { ...described, callers: CALLERS };
}

/** The headers that say who is calling. `fresh`: the API refused what was kept. */
function credentials(as, fresh) {
  if (as === 'nobody') return {};
  return as === 'resident' ? resident({ fresh }) : staff(as, { fresh });
}

/** A form field is text: a list or an object goes as JSON, and nothing is not sent. */
const asFields = (body) =>
  Object.fromEntries(
    Object.entries(body ?? {}).map(([name, value]) => [
      name,
      value === null ? undefined : typeof value === 'object' ? JSON.stringify(value) : value,
    ]),
  );

export async function askBackend(input) {
  const { method, path, as = 'nobody', params, query, body, photos = [] } = input ?? {};
  if (!CALLERS.includes(as)) throw new Refused(`Nobody to call as "${as}".`);
  const known = (described ?? (await backendApi())).operations;
  const operation = known.find((found) => found.method === method && found.path === path);
  if (!operation) throw new Refused(`The API describes no "${method} ${path}".`);
  const address = addressOf(operation, params, query);
  const upload = operation.body?.files;
  if (upload && (typeof body !== 'object' || Array.isArray(body)))
    throw new Refused('The fields of a form must be a JSON object.');
  if (!Array.isArray(photos) || photos.some((photo) => typeof photo !== 'string'))
    throw new Refused('"photos" must be a list of sample names or pictures.');
  // Read once before anything is sent: a picture that is not a tuning sample stops here.
  const form = () => formOf(asFields(body), photos, upload.field);
  if (upload) await form().catch((error) => Promise.reject(new Refused(error.message)));

  const ask = async (fresh) =>
    api(method, address, {
      headers: await credentials(as, fresh),
      ...(upload ? { form: await form() } : operation.body ? { json: body } : {}),
    });
  const asked = hideSecrets(upload ? { ...body, [upload.field]: photos } : (body ?? null));
  const hidden = as === 'resident' ? 'x-device-id' : 'authorization';
  const call = {
    id: randomUUID(),
    parentId: null,
    from: 'console',
    as,
    method,
    url: `${API_URL}/v1${address}`,
    startedAt: Date.now(),
    requestHeaders: as === 'nobody' ? {} : { [hidden]: '(hidden)' },
    request: operation.body ? shorten(asked) : null,
  };
  try {
    let answer = await ask(false);
    // The token ran out, or the API no longer knows the device: once more with a new one.
    if (keptCredentialRefused(as, answer)) answer = await ask(true);
    const { status, ms, requestId, retryAfter } = answer;
    const shown = hideSecrets(answer.body);
    const reportId = typeof answer.body?.reportId === 'string' ? answer.body.reportId : null;
    const headers = { 'x-request-id': requestId, 'retry-after': retryAfter };
    record({ ...call, status, response: shorten(shown), ms, reportId, answerHeaders: headers });
    const sent = { address: `${method} /v1${address}`, body: call.request };
    return { status, ms, requestId, retryAfter, reportId, as, body: shown, sent };
  } catch (error) {
    record({ ...call, error: error.cause?.code ?? error.message, ms: Date.now() - call.startedAt });
    throw error;
  }
}
