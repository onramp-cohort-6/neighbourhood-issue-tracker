/**
 * WHAT WORKS AND WHAT IS MISSING, found out each time it is asked.
 *
 * Every line carries its evidence: a row in the database, a recorded call, or the line of
 * code that decides it. Nothing here is a remembered list, so a gap that somebody closes
 * disappears by itself.
 *
 *   works      seen working since the console started
 *   untested   built, and not used yet in this session
 *   gap        built on one side only, or decided not to happen
 *   broken     should work, and the last try failed
 */
import { readFile, readdir } from 'node:fs/promises';
import { join } from 'node:path';
import { askAi, mailsHeld } from './backend.mjs';
import { BACKEND, FEATURES, MAIL_URL, ROOT, SMTP_HOST, mode } from './services.mjs';
import { demoMunicipality, municipalities, shared, tenant } from './store.mjs';
import { calls, kindOf } from './trace.mjs';

const PIPELINE = 'apps/worker/src/reports/report-pipeline.ts';
/**
 * Who a gap waits for is written by hand, from the backend's own plan as read on 2026-12-28.
 * The evidence of a line is live; its owner is not, so check the plan when in doubt.
 */
const BACKEND_PLAN = 'backend/docs/backend-plan.md';
/** The confidence the AI side proposes to review below (measured, not agreed yet). */
const REVIEW_BELOW = 0.9;

const SOURCE_KEPT_MS = 60_000;
const sources = new Map();
/** The code of a folder as one text. Kept for a minute: reading it is hundreds of files. */
function sourceText(folder) {
  const kept = sources.get(folder);
  if (kept && kept.until > Date.now()) return kept.text;
  const text = readSource(folder);
  sources.set(folder, { text, until: Date.now() + SOURCE_KEPT_MS });
  return text;
}

async function readSource(folder) {
  const entries = await readdir(folder, { recursive: true, withFileTypes: true });
  const files = entries.filter(
    (entry) => entry.isFile() && /\.tsx?$/.test(entry.name) && !entry.name.includes('.spec.'),
  );
  const texts = await Promise.all(
    files.map((entry) => readFile(join(entry.parentPath, entry.name), 'utf8')),
  );
  return texts.join('\n');
}

const line = (area, title, state, evidence, extra = {}) => ({
  area,
  title,
  state,
  evidence,
  ...extra,
});

async function endpointLines(backendSource) {
  const all = { ...shared.AI_ENDPOINTS, ...shared.AI_OPTIONAL_ENDPOINTS };
  return Promise.all(
    Object.entries(all).map(async ([name, path]) => {
      // An empty question is refused before any model is asked, so this costs nothing.
      const offered = await askAi(path, {}).then(
        ({ status }) => status !== 404,
        () => null,
      );
      const caller = new RegExp(`AI_(OPTIONAL_)?ENDPOINTS\\.${name}\\b`).test(backendSource);
      const recorded = calls.filter((call) => kindOf(call) === path);
      const seen = recorded.filter((call) => !call.aiStopped);
      const stopped = recorded.length - seen.length;
      const last = seen.at(-1);
      const ms =
        seen.length && Math.round(seen.reduce((sum, call) => sum + call.ms, 0) / seen.length);
      const title = `Backend asks ${path}`;
      if (!caller) {
        return line(
          'AI link',
          title,
          'gap',
          'Offered by the AI service; no code in the backend calls it.',
          { owner: 'Backend' },
        );
      }
      if (offered === null)
        return line('AI link', title, 'broken', 'The AI service does not answer.');
      if (!offered) return line('AI link', title, 'gap', 'Switched off in the AI service (404).');
      if (!last) return line('AI link', title, 'untested', 'No call recorded yet. Run a scenario.');
      const summary = `${seen.length} calls, ${ms} ms on average, last answer ${last.status ?? last.error}${
        stopped ? ` (${stopped} more while the AI service was stopped)` : ''
      }`;
      return line('AI link', title, last.status === 200 ? 'works' : 'broken', summary);
    }),
  );
}

function queueLines() {
  return Object.values(shared.QUEUES)
    .filter((name) => !shared.PROCESSED_QUEUES.includes(name))
    .map((name) =>
      line('Queues', `Jobs in "${name}"`, 'gap', 'The queue has a name but no processor.', {
        owner: 'Backend',
      }),
    );
}

function modelLines() {
  const asked = calls.filter((call) => kindOf(call) === 'model' && call.url.includes('/chat/'));
  const answered = asked.filter((call) => call.status === 200);
  const title = 'A report goes through the real model';
  if (answered.length > 0) {
    return [
      line(
        'Model',
        title,
        'works',
        `${answered.length} of ${asked.length} model calls answered 200.`,
      ),
    ];
  }
  if (asked.length > 0)
    return [line('Model', title, 'broken', `Last answer: ${asked.at(-1).status}.`)];
  const why = mode.provider === 'stub' ? 'The AI service runs without a model.' : 'No call yet.';
  return [line('Model', title, 'untested', why)];
}

async function embeddingLines() {
  const demo = await demoMunicipality();
  const columns = await tenant(
    demo.id,
    `select table_name, column_name from information_schema.columns where udt_name = 'vector'`,
  );
  const sent = calls.filter((call) => call.response?.embedding).length;
  return [
    columns.length > 0
      ? line('Duplicates', 'Vectors are stored', 'works', JSON.stringify(columns))
      : line(
          'Duplicates',
          'Vectors are stored',
          'gap',
          `No table has a vector column, so the worker drops them (${sent} received this session) and always sends similarity: null.`,
          {
            owner: 'AI side first: confirm the vector size. Then backend',
            where: `${BACKEND_PLAN}: next step 2 and open decision 6`,
          },
        ),
  ];
}

async function dataLines(pipeline) {
  const totals = { unsure: 0, failed: 0, untranslated: 0, issues: 0 };
  for (const { id, status } of await municipalities()) {
    if (status === 'suspended') continue;
    const [row] = await tenant(
      id,
      `select
         (select count(*) from issue)::int as issues,
         (select count(*) from issue where title_en is null or title_ar is null or title_fr is null)::int
           as untranslated,
         (select count(*) from issue_event where data->>'reason' = 'NOT_CIVIC'
            and (data->>'confidence')::float < $1)::int as unsure,
         (select count(distinct e.issue_id) from issue_event e join issue i on i.id = e.issue_id
            where e.data->>'reason' = 'CLASSIFICATION_FAILED' and i.needs_review)::int as failed`,
      [REVIEW_BELOW],
    );
    for (const key of Object.keys(totals)) totals[key] += row[key];
  }
  const lines = [];
  if (/needsReview: !analysis\.ok \|\| suspicious,/.test(pipeline)) {
    lines.push(
      line(
        'Decisions',
        'An unsure answer is sent to staff',
        'gap',
        `Only a failed analysis or one with orders in it is flagged; the confidence is not looked at. Rejected below ${REVIEW_BELOW} so far: ${totals.unsure}.`,
        { owner: 'Team, then backend', where: PIPELINE },
      ),
    );
  }
  const again = Object.keys(shared.JOB_SCHEDULES).some((name) => /anal|classif/i.test(name));
  if (!again) {
    lines.push(
      line(
        'Decisions',
        'A report the AI missed is analysed again',
        'gap',
        `No recurring job does it: the contract says such an issue waits for a person. Issues waiting because the AI failed: ${totals.failed}.`,
        { owner: 'Team: is a retry wanted?', where: 'backend/docs/ai-contract.md' },
      ),
    );
  }
  lines.push(
    line(
      'Languages',
      'Every issue has a title in three languages',
      totals.untranslated === 0 ? 'works' : mode.provider === 'stub' ? 'untested' : 'broken',
      `${totals.untranslated} of ${totals.issues} issues miss a language.${
        mode.provider === 'stub' ? ' Without a model nothing is translated.' : ''
      }`,
    ),
  );
  return lines;
}

function requestIdLine() {
  const asked = calls.filter((call) => call.from === 'worker');
  const title = 'The AI service logs under the same request ID';
  if (asked.length === 0) return line('Tracing', title, 'untested', 'No call recorded yet.');
  const sent = asked.some((call) => call.requestHeaders['x-request-id']);
  return sent
    ? line('Tracing', title, 'works', 'The worker sends X-Request-Id.')
    : line(
        'Tracing',
        title,
        'gap',
        `None of ${asked.length} recorded calls carried X-Request-Id, so the two logs cannot be joined.`,
        {
          owner: 'A proposal: the contract does not ask for it. Then backend',
          where: 'apps/worker/src/ai/http-civic-ai.ts',
        },
      );
}

/** Email is a matter of how the services are set up here, so that is what this reads. */
async function emailLine() {
  const email = (state, evidence, owner) =>
    line('Email', 'Emails are sent', state, evidence, {
      ...(owner && { owner }),
      where: 'packages/mail/src/create-mailer.ts',
    });
  if (!SMTP_HOST) {
    return email(
      'gap',
      'SMTP_HOST and MAIL_FROM are not both set here, so the services write each email to their log.',
      'Whoever runs the services: copy the SMTP_* and MAIL_FROM lines of backend/.env.example into backend/.env (they point at Mailpit)',
    );
  }
  if (!MAIL_URL)
    return email('untested', `Sent through ${SMTP_HOST}, which this console cannot read.`);
  const held = await mailsHeld();
  if (held === null) {
    return email(
      'broken',
      `Mailpit does not answer at ${MAIL_URL}, so sending fails.`,
      'Whoever runs the services: docker compose up -d mailpit, in backend/',
    );
  }
  return held > 0
    ? email('works', `Mailpit holds ${held} ${held === 1 ? 'email' : 'emails'}.`)
    : email('untested', 'Mailpit is running and holds no email yet.');
}

export async function findGaps() {
  const read = (path) => readFile(join(BACKEND, path), 'utf8');
  const [worker, api, pipeline, frontend] = await Promise.all([
    sourceText(join(BACKEND, 'apps', 'worker', 'src')),
    sourceText(join(BACKEND, 'apps', 'api', 'src')),
    read(PIPELINE),
    sourceText(join(ROOT, 'frontend', 'src')),
  ]);
  const lines = [
    ...(await endpointLines(`${worker}\n${api}`)),
    ...modelLines(),
    requestIdLine(),
    ...(await embeddingLines()),
    ...(await dataLines(pipeline)),
    ...queueLines(),
    await emailLine(),
  ];
  const connected = /\/v1\/|API_URL/.test(frontend);
  lines.push(
    connected
      ? line(
          'Frontend',
          'The frontend uses the backend',
          'untested',
          'It names the API; not checked here.',
        )
      : line(
          'Frontend',
          'The frontend uses the backend',
          'gap',
          'No file under frontend/src names the API: it keeps its own data in the browser.',
          { owner: 'Frontend' },
        ),
  );
  const off = FEATURES.filter((name) => !mode.features[name]);
  if (off.length > 0) lines.push(line('AI link', 'Switched off here', 'untested', off.join(', ')));
  const order = ['broken', 'gap', 'untested', 'works'];
  return lines.sort((a, b) => order.indexOf(a.state) - order.indexOf(b.state));
}
