/**
 * Turns the API's own description (OpenAPI) into what the tab "Ask the backend" needs: the
 * endpoints by tag, the inputs of each, a body to start from, and the address of one call.
 * Nothing here asks anybody anything, so it can be tried without a running service.
 */

/** A request this console does not pass on. Answered 400 with the reason, not 500. */
export class Refused extends Error {
  status = 400;
}

const METHODS = ['get', 'post', 'put', 'patch', 'delete'];
const SECRET_KEYS = /(token|password|secret)$|^deviceId$/i;

/** A copy with every token, password and device ID replaced, whatever the depth. */
export function hideSecrets(value) {
  if (Array.isArray(value)) return value.map(hideSecrets);
  if (!value || typeof value !== 'object') return value;
  return Object.fromEntries(
    Object.entries(value).map(([key, item]) => [
      key,
      SECRET_KEYS.test(key) && item !== null ? '(hidden)' : hideSecrets(item),
    ]),
  );
}

/**
 * True when the API refused what the console kept for this caller, a device ID or a sign-in,
 * so that asking again with a new one can help. The API answers 401 in other cases too: a
 * resident on a staff route, a staff member on a resident's route, a wrong password. A new
 * device or sign-in changes nothing there, and would replace one that was still good.
 */
export function keptCredentialRefused(as, answer) {
  if (as === 'nobody' || answer.status !== 401) return false;
  const code = answer.body?.error?.code;
  return as === 'resident' ? code === 'INVALID_DEVICE_ID' : code === 'UNAUTHENTICATED';
}

const TEXTS = {
  'date-time': '2026-12-29T08:00:00.000Z',
  date: '2026-12-29',
  email: 'new@demo.test',
};

/** A point inside the seeded municipality: the smallest allowed latitude is the South Pole. */
const PLACES = { lat: 33.98, lng: 35.63 };

/**
 * A value that fits a schema, to start a body from: its example or default when it has one,
 * the first allowed value, the smallest number. `resolve` follows a `$ref`.
 */
export function exampleOf(schema, resolve = (found) => found ?? {}, depth = 0) {
  const { example, default: preset, enum: allowed, type, ...rest } = resolve(schema);
  if (example !== undefined) return example;
  if (preset !== undefined) return preset;
  if (allowed) return allowed[0];
  const next = (child) => exampleOf(child, resolve, depth + 1);
  const choice = (rest.anyOf ?? rest.oneOf)?.find((option) => resolve(option).type !== 'null');
  if (choice) return next(choice);
  if (rest.allOf) return Object.assign({}, ...rest.allOf.map(next));
  if (type === 'object' || rest.properties) {
    // A schema that holds itself would never end.
    if (depth > 6) return {};
    const fields = Object.entries(rest.properties ?? {}).map(([name, child]) => [
      name,
      PLACES[name] ?? next(child),
    ]);
    if (fields.length === 0 && typeof rest.additionalProperties === 'object') {
      // A text kept per language: `{ "en": "..." }`.
      return { en: next(rest.additionalProperties) };
    }
    return Object.fromEntries(fields);
  }
  if (type === 'array') return rest.items && depth <= 6 ? [next(rest.items)] : [];
  if (type === 'integer' || type === 'number') return rest.minimum ?? 0;
  if (type === 'boolean') return false;
  if (type === 'string') return TEXTS[rest.format] ?? (rest.minLength > 0 ? 'text' : '');
  return null;
}

const isFile = (schema) => schema.format === 'binary';

/** The body of an operation: JSON to edit, or the text fields of a form and its files. */
function bodyOf(operation, resolve) {
  const content = operation.requestBody?.content ?? {};
  const form = content['multipart/form-data'];
  if (form) {
    const { properties = {}, ...schema } = resolve(form.schema);
    const files = Object.entries(properties)
      .map(([field, found]) => [field, resolve(found)])
      .filter(([, found]) => isFile(found) || isFile(resolve(found.items)))
      .map(([field, found]) => ({
        field,
        min: found.minItems ?? 0,
        max: found.maxItems ?? 1,
        about: found.description ?? '',
      }));
    const texts = Object.fromEntries(
      Object.entries(properties).filter(([field]) => !files.some((file) => file.field === field)),
    );
    return {
      kind: 'form',
      example: exampleOf({ ...schema, type: 'object', properties: texts }, resolve),
      files: files[0] ?? null,
    };
  }
  const json = content['application/json'] ?? Object.values(content)[0];
  if (!json) return null;
  const example = json.example ?? Object.values(json.examples ?? {})[0]?.value;
  return { kind: 'json', example: example ?? exampleOf(json.schema, resolve), files: null };
}

/** Who to call as when nothing else was chosen, from what the description asks for. */
function callerOf(operation, parameters, access) {
  if (parameters.some(({ name, in: where }) => where === 'header' && /^x-device-id$/i.test(name)))
    return 'resident';
  if (!operation.security?.length) return 'nobody';
  if (/Municipality manager/.test(access)) return 'manager';
  if (/Field officer/.test(access)) return 'roads';
  return /Viewer/.test(access) ? 'viewer' : 'admin';
}

/**
 * Every operation of the document, with its tag, what it says about itself, its path and
 * query inputs and a body to start from. Headers are left out: the console sends them.
 */
export function describeApi(document) {
  const resolve = (schema) => {
    const name = /^#\/components\/schemas\/(.+)$/.exec(schema?.$ref ?? '')?.[1];
    return (name ? document.components?.schemas?.[name] : schema) ?? {};
  };
  const operations = Object.entries(document.paths ?? {}).flatMap(([path, methods]) =>
    Object.entries(methods)
      .filter(([method]) => METHODS.includes(method))
      .map(([method, operation]) => {
        const all = [...(methods.parameters ?? []), ...(operation.parameters ?? [])];
        const description = operation.description ?? '';
        const access = /\*\*Access:\*\* (.+)/.exec(description)?.[1] ?? 'Not said.';
        const parameters = all
          .filter(({ in: where }) => where === 'path' || where === 'query')
          .map(({ name, in: where, required, description: about, schema }) => {
            const { type, enum: options, items } = resolve(schema);
            return {
              name,
              in: where,
              required: Boolean(required) || where === 'path',
              about: about ?? '',
              type: type ?? 'string',
              list: type === 'array',
              options: options ?? resolve(items).enum ?? null,
            };
          });
        return {
          method: method.toUpperCase(),
          path,
          tag: operation.tags?.[0] ?? 'other',
          summary: operation.summary ?? '',
          about: description.split('\n\n')[0],
          description,
          access,
          callAs: callerOf(operation, all, access),
          parameters,
          body: bodyOf(operation, resolve),
        };
      }),
  );
  const used = new Set(operations.map(({ tag }) => tag));
  const named = (document.tags ?? []).map(({ name }) => name).filter((name) => used.has(name));
  return { tags: [...new Set([...named, ...used])], operations };
}

/**
 * The address of one call, without the `/v1` in front: the path with its values, then the
 * query. A list goes as one value with commas (`status=reported,resolved`), as typed.
 */
export function addressOf(operation, params = {}, query = {}) {
  const plain = (value) => value && typeof value === 'object' && !Array.isArray(value);
  if (!plain(params) || !plain(query)) throw new Refused('"params" and "query" must be objects.');
  const path = operation.path.replace(/^\/v1/, '').replace(/\{([^}]+)\}/g, (_, name) => {
    const value = String(params[name] ?? '').trim();
    if (!value) throw new Refused(`The path needs a value for "${name}".`);
    const parts = value.split('/');
    if (parts.some((part) => part === '.' || part === '..'))
      throw new Refused(`"${name}" may not climb out of its path.`);
    // A photo's path has folders in it; every other value has no slash to keep.
    return parts.map(encodeURIComponent).join('/');
  });
  const search = new URLSearchParams();
  for (const [name, value] of Object.entries(query)) {
    if (!['string', 'number', 'boolean'].includes(typeof value))
      throw new Refused(`The query value "${name}" must be a text, a number or true/false.`);
    if (String(value) !== '') search.append(name, String(value));
  }
  return search.size > 0 ? `${path}?${search}` : path;
}
