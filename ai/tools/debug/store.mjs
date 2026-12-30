/** Reads what the backend stored: both databases and the queues. Never writes. */
import { createRequire } from 'node:module';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { Refused } from './api-forms.mjs';
import { BACKEND, backendEnv } from './services.mjs';

// The backend's own packages, from its own node_modules: nothing is installed for this tool.
const dbRequire = createRequire(join(BACKEND, 'packages', 'db', 'package.json'));
const workerRequire = createRequire(join(BACKEND, 'apps', 'worker', 'package.json'));
const pg = dbRequire('pg');
const { Queue } = workerRequire('bullmq');
const load = (...path) => import(pathToFileURL(join(BACKEND, ...path)).href);
export const shared = await load('packages', 'shared', 'dist', 'index.js');
const { signedMediaPath } = await load('packages', 'db', 'dist', 'media-url.js');

const SECRET_COLUMNS = /password_hash|token_hash/;
const pools = new Map();

function pool(name, options) {
  if (!pools.has(name)) {
    const created = new pg.Pool({
      ...options,
      max: 2,
      connectionTimeoutMillis: 3000,
      // The console only looks: the database itself refuses anything else.
      options: '-c default_transaction_read_only=on -c statement_timeout=5000',
    });
    created.on('error', () => {});
    pools.set(name, created);
  }
  return pools.get(name);
}

const mainPool = () => pool('main', { connectionString: backendEnv.MAIN_DATABASE_URL });

export async function main(text, values) {
  return (await mainPool().query(text, values)).rows;
}

export async function municipalities() {
  return main('select id, slug, name_en, status, db_ref from municipality order by id');
}

/** The municipality the seed creates. Every test of this tool happens in it. */
const DEMO_ID = 'mun_demo';
export async function demoMunicipality() {
  const [row] = await main('select id, slug from municipality where id = $1', [DEMO_ID]);
  if (!row) throw new Error(`no municipality ${DEMO_ID}: run the seed (--setup)`);
  return row;
}

export async function tenant(municipalityId, text, values) {
  const [row] = await main('select db_ref from municipality where id = $1', [municipalityId]);
  if (!row) throw new Refused(`no municipality ${municipalityId}`);
  const { host, port, database, user, passwordSecret } = row.db_ref;
  const password = backendEnv[passwordSecret];
  return (await pool(municipalityId, { host, port, database, user, password }).query(text, values))
    .rows;
}

const query = (db, text, values) => (db === 'main' ? main(text, values) : tenant(db, text, values));

export async function tables(db) {
  const names = await query(
    db,
    `select table_name as name from information_schema.tables
     where table_schema = 'public' and table_type = 'BASE TABLE' and table_name <> 'spatial_ref_sys'
     order by 1`,
  );
  return Promise.all(
    names.map(async ({ name }) => {
      const [{ count }] = await query(db, `select count(*)::int as count from "${name}"`);
      return { name, count };
    }),
  );
}

/** A table's columns as SQL, with places as coordinates and secrets masked. */
async function selectList(db, table) {
  const columns = await query(
    db,
    `select column_name as name, udt_name as type from information_schema.columns
     where table_schema = 'public' and table_name = $1 order by ordinal_position`,
    [table],
  );
  if (columns.length === 0) throw new Refused(`no table ${table}`);
  return columns.map(({ name, type }) => {
    if (SECRET_COLUMNS.test(name)) return `'(hidden)' as "${name}"`;
    if (type === 'geography') return `left(ST_AsText("${name}"), 200) as "${name}"`;
    return `"${name}"`;
  });
}

export async function rows(db, table, limit = 50) {
  const columns = await selectList(db, table);
  // Newest first where the table can say so.
  const all = columns.join(' ');
  const order = ['created_at', 'reported_at', 'updated_at'].find((name) =>
    all.includes(`"${name}"`),
  );
  return query(
    db,
    `select ${columns.join(', ')} from "${table}"
     ${order ? `order by "${table}"."${order}" desc` : ''} limit $1`,
    [limit],
  );
}

/** Rows of a table by one column. Column and table names come from this tool, never a request. */
export async function rowsWhere(db, table, column, value) {
  const columns = await selectList(db, table);
  return query(db, `select ${columns.join(', ')} from "${table}" where "${column}" = $1`, [value]);
}

const queues = new Map();
function queue(name) {
  if (!queues.has(name)) {
    const connection = shared.redisConnection(backendEnv.REDIS_URL);
    const created = new Queue(name, {
      connection: { ...connection, maxRetriesPerRequest: 1, enableOfflineQueue: false },
    });
    created.on('error', () => {});
    queues.set(name, created);
  }
  return queues.get(name);
}

/**
 * `failed` only when the job ended as failed: BullMQ keeps the reason of an earlier try on a
 * job that a later try completed, and that old reason is in `lastError`.
 */
async function jobView(found) {
  const state = await found.getState();
  return {
    id: found.id,
    data: found.data,
    result: found.returnvalue,
    state,
    failed: state === 'failed' ? (found.failedReason ?? 'failed') : null,
    lastError: found.failedReason ?? null,
    attempts: found.attemptsMade,
    addedAt: found.timestamp,
    startedAt: found.processedOn,
    finishedAt: found.finishedOn,
  };
}

export async function queueCounts() {
  return Promise.all(
    Object.values(shared.QUEUES).map(async (name) => ({
      name,
      processed: shared.PROCESSED_QUEUES.includes(name),
      counts: await queue(name).getJobCounts('waiting', 'active', 'delayed', 'completed', 'failed'),
    })),
  );
}

export async function jobs(name, limit = 25) {
  if (!Object.values(shared.QUEUES).includes(name)) throw new Refused(`no queue ${name}`);
  const found = await queue(name).getJobs(
    ['active', 'waiting', 'delayed', 'failed', 'completed'],
    0,
    limit - 1,
  );
  return Promise.all(found.filter(Boolean).map(jobView));
}

/** Adds a job now that the worker's schedule adds by itself, such as an hourly sweep. Its ID. */
export async function addJob(name, data) {
  if (!Object.values(shared.QUEUES).includes(name)) throw new Refused(`no queue ${name}`);
  const added = await queue(name).add('console', data, shared.DEFAULT_JOB_OPTIONS);
  return added.id;
}

export async function job(name, id) {
  const found = await queue(name).getJob(id);
  return found ? jobView(found) : null;
}

/** A link to a stored photo, signed the way the API signs it. */
export const photoPath = (path) => signedMediaPath(backendEnv.MEDIA_URL_SECRET, path);
