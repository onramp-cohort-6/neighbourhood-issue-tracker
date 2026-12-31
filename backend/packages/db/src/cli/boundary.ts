/**
 * boundary.ts: reads the outline of a municipality from a GeoJSON file.
 *
 *   pnpm db:boundary <id or slug> <file.geojson> [--where PROPERTY=value] [--write]
 *
 * Without --write it only says what the outline would do; nothing is stored.
 * --where chooses the features of a file that holds several municipalities.
 */
import { readFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { BoundaryFileError, boundaryFromGeoJson } from '../boundary-file.js';
import { createMainDb } from '../client.js';
import { loadRootEnv, requireEnv } from '../env.js';
import { checkBoundaryFor, storeBoundary } from '../provisioning.js';

const USAGE =
  'Usage: pnpm db:boundary <id or slug> <file.geojson> [--where PROPERTY=value] [--write]';

/** Stops the command with a message for the person who ran it, without a stack trace. */
function stop(message: string): never {
  console.error(message);
  process.exit(1);
}

const args = process.argv.slice(2);
const write = args.includes('--write');
const whereAt = args.indexOf('--where');
const whereText = whereAt === -1 ? null : (args[whereAt + 1] ?? '');
const [idOrSlug, file, ...rest] = args.filter(
  (arg, index) =>
    arg !== '--write' && index !== whereAt && (whereAt === -1 || index !== whereAt + 1),
);
if (!idOrSlug || !file || rest.length > 0 || idOrSlug.startsWith('--')) stop(USAGE);

const equals = whereText?.indexOf('=') ?? -1;
if (whereText !== null && equals < 1) stop(`--where needs PROPERTY=value\n${USAGE}`);
const where =
  whereText === null
    ? undefined
    : { property: whereText.slice(0, equals), value: whereText.slice(equals + 1) };

// pnpm runs a script from the package's folder: the path is the caller's.
const path = resolve(process.env.INIT_CWD ?? process.cwd(), file);
let json: unknown;
try {
  json = JSON.parse(await readFile(path, 'utf8'));
} catch (error) {
  stop(`Cannot read ${path}: ${error instanceof Error ? error.message : String(error)}`);
}

let outline: ReturnType<typeof boundaryFromGeoJson>;
try {
  outline = boundaryFromGeoJson(json, { where });
} catch (error) {
  if (error instanceof BoundaryFileError) stop(error.message);
  throw error;
}

loadRootEnv();
const main = createMainDb(requireEnv('MAIN_DATABASE_URL'), 1);
try {
  const check = await checkBoundaryFor(main.db, idOrSlug, outline.boundary);
  if (!check) stop(`No municipality has the ID or slug "${idOrSlug}"`);
  const { municipality } = check;
  console.log(`${municipality.id} (${municipality.status})`);
  console.log(
    `file: ${outline.features} feature(s), ${outline.polygons} polygon(s), ${outline.points} points`,
  );
  if (!check.valid) {
    stop(
      'The outline crosses itself, or two of its parts share a border (merge those in a GIS tool first). Nothing was stored.',
    );
  }
  console.log(`area: ${check.areaKm2.toFixed(2)} km2`);
  console.log(`reports waiting inside it: ${check.waitingReports}`);
  if (municipality.hasBoundary) console.log('It replaces the outline the municipality has now.');
  if (municipality.status !== 'active') {
    console.log('Reports are routed to it only once the municipality is active.');
  }
  if (write) {
    await storeBoundary(main.db, municipality.id, outline.boundary);
    console.log('Stored.');
  } else {
    console.log('Nothing was stored. Run it again with --write to store the outline.');
  }
} finally {
  await main.pool.end();
}
