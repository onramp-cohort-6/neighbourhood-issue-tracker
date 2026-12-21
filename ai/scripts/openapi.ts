import { readFile, writeFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { buildOpenApi } from '../src/http/openapi.js';

/**
 * WRITES ai/openapi.json
 *
 *   pnpm openapi
 *
 * Run it after changing a request or answer schema, an endpoint or an error code,
 * and commit the result. `pnpm test` fails while the file is out of date.
 */
const AI_ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const { version } = JSON.parse(await readFile(join(AI_ROOT, 'package.json'), 'utf8')) as {
  version: string;
};
const target = join(AI_ROOT, 'openapi.json');
await writeFile(target, `${JSON.stringify(buildOpenApi(version), null, 2)}\n`);
console.log(`written: ${target}`);
