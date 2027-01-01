/** The page of the debug console. Text from reports is only ever set as text, never as HTML. */
const $ = (id) => document.getElementById(id);

/** h('p', { class: 'muted' }, 'text', child, …) */
function h(tag, attributes = {}, ...children) {
  const node = document.createElement(tag);
  for (const [name, value] of Object.entries(attributes ?? {})) {
    if (name.startsWith('on')) node.addEventListener(name.slice(2), value);
    else if (name in node && typeof value !== 'string') node[name] = value;
    else if (value !== null && value !== undefined && value !== false)
      node.setAttribute(name, value);
  }
  node.append(
    ...children
      .flat(Infinity)
      .filter((child) => child !== null && child !== undefined && child !== false),
  );
  return node;
}

/** No request waits for ever: a slow link must not leave the page hanging without a word. */
const WAIT_MS = 30_000;

async function get(path) {
  const response = await fetch(path, { signal: AbortSignal.timeout(WAIT_MS) });
  const body = await response.json();
  if (!response.ok) throw new Error(body?.error ?? `status ${response.status}`);
  return body;
}

async function post(path, body) {
  const response = await fetch(path, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'X-Debug-Console': '1' },
    body: JSON.stringify(body),
  });
  const answer = await response.json();
  if (!response.ok) throw new Error(answer?.error ?? `status ${response.status}`);
  return answer;
}

function notice(text) {
  $('notice').textContent = text ?? '';
  $('notice').hidden = !text;
}

/** Runs what a button does: the button waits, and a failure is shown. */
const act = (work) => async (event) => {
  const button = event.currentTarget;
  button.disabled = true;
  notice(null);
  try {
    await work(event);
  } catch (error) {
    notice(error.message);
  } finally {
    button.disabled = false;
  }
};

const pretty = (value) => (typeof value === 'string' ? value : JSON.stringify(value, null, 2));
const code = (value) => h('pre', { dir: 'auto' }, pretty(value));
const time = (at) => (at ? new Date(at).toLocaleTimeString([], { hour12: false }) : '–');
const seconds = (ms) => (ms < 1000 ? `${ms} ms` : `${(ms / 1000).toFixed(1)} s`);
const heading = (title, about) => [h('h2', {}, title), h('p', { class: 'muted' }, about)];
/** A stored photo, small; the link opens it in full size. */
const photoOf = (path) =>
  h(
    'a',
    {
      href: `/photo?path=${encodeURIComponent(path)}`,
      target: '_blank',
      rel: 'noopener',
      title: 'Open the photo in full size',
    },
    h('img', {
      src: `/photo?size=small&path=${encodeURIComponent(path)}`,
      alt: 'Stored photo',
      width: 88,
      height: 66,
      loading: 'lazy',
      onerror: (event) =>
        event.target.parentElement.replaceWith(
          h('span', { class: 'muted' }, 'This photo is not in storage.'),
        ),
    }),
  );

const STATE_WORDS = {
  works: ['Works', 'good'],
  gap: ['Missing', 'warn'],
  broken: ['Broken', 'bad'],
  untested: ['Not tried', 'muted'],
  passed: ['Passed', 'good'],
  failed: ['Failed', 'bad'],
  running: ['Running…', 'warn'],
  waiting: ['Waiting', 'muted'],
  skipped: ['Skipped', 'muted'],
  done: ['Done', 'good'],
};
const stateWord = (state) => {
  const [word, tone] = STATE_WORDS[state] ?? ['Not run', 'muted'];
  return h('span', { class: `state ${tone}` }, word);
};

let status = null;
let current = null;

// ---- header --------------------------------------------------------------------------

const SERVICE_NAMES = { ai: 'AI service', api: 'API', worker: 'Worker' };

function drawHeader() {
  $('services').replaceChildren(
    ...Object.entries(status.services).map(([name, service]) => {
      const [word, tone] = service.healthy
        ? ['up', 'good']
        : service.running
          ? ['starting', 'warn']
          : ['stopped', 'bad'];
      const button = (action, label) =>
        h(
          'button',
          {
            class: 'small',
            onclick: act(async () => (await post('/api/service', { name, action }), refresh())),
          },
          label,
        );
      return h(
        'div',
        { class: 'service' },
        SERVICE_NAMES[name],
        h('span', { class: `state ${tone}` }, word),
        service.running
          ? [button('restart', 'Restart'), button('stop', 'Stop')]
          : button('start', 'Start'),
      );
    }),
  );
  const { provider, model, hasKey, budgetUsd } = status.mode;
  const live = provider === 'openrouter';
  const missing = !hasKey ? 'OPENROUTER_API_KEY' : !model ? 'OPENROUTER_MODEL' : null;
  const whyNoModel = missing ? `ai/.env has no ${missing}` : 'switched off here';
  $('mode').replaceChildren(
    h('span', {}, live ? `Real model: ${model}` : `No model (free): ${whyNoModel}`),
    h('span', { class: 'muted' }, `spent $${status.costUsd.toFixed(4)} of $${budgetUsd}`),
    h(
      'button',
      {
        class: 'small',
        disabled: !live && Boolean(missing),
        title: missing ? whyNoModel : '',
        onclick: act(async () => {
          const question = `Use ${model}? Each report then costs about $0.003 to $0.007. The console stops paying at $${budgetUsd}, counted until it is started again.`;
          if (!live && !confirm(question)) return;
          await post('/api/mode', { provider: live ? 'stub' : 'openrouter' });
          await refresh();
        }),
      },
      live ? 'Switch the model off' : 'Use the real model',
    ),
  );
}

// ---- calls ---------------------------------------------------------------------------

const WHO = { ai: 'AI service', api: 'API', worker: 'Worker', console: 'Console' };
function target(call) {
  // A call sent from "Ask the backend".
  if (call.from === 'console') return `API ${call.method} ${new URL(call.url).pathname}`;
  if (call.kind === 'model')
    return `OpenRouter ${new URL(call.url).pathname.split('/').slice(3).join('/')}`;
  if (call.kind === 'photo') return 'API, photo download';
  return `AI service ${call.kind}`;
}

function callView(call) {
  const ok = call.status >= 200 && call.status < 300;
  return h(
    'details',
    {},
    h(
      'summary',
      {},
      h('span', { class: 'muted' }, time(call.startedAt)),
      h('strong', {}, `${WHO[call.from]} → ${target(call)}`),
      h('span', { class: `state ${ok ? 'good' : 'bad'}` }, String(call.status ?? call.error)),
      h('span', { class: 'muted' }, seconds(call.ms)),
      call.response?.usage?.cost
        ? h('span', { class: 'muted' }, `$${call.response.usage.cost.toFixed(5)}`)
        : null,
      call.as ? h('span', { class: 'muted' }, `as ${call.as}`) : null,
      call.reportId
        ? h(
            'button',
            { class: 'small', onclick: () => open('reports', call.reportId) },
            'Follow the report',
          )
        : null,
    ),
    h(
      'div',
      { class: 'columns' },
      h('div', {}, h('span', { class: 'muted' }, 'Sent'), code(call.request ?? call.url)),
      h('div', {}, h('span', { class: 'muted' }, 'Answered'), code(call.response ?? call.error)),
    ),
    h(
      'details',
      {},
      h('summary', {}, 'Address and headers'),
      code({ url: call.url, ...call.requestHeaders, ...call.answerHeaders }),
    ),
    call.children.map(callView),
  );
}

// ---- views ---------------------------------------------------------------------------

async function gapsView() {
  const [lines, endpoints] = await Promise.all([
    get('/api/gaps'),
    get('/api/endpoints').catch(() => []),
  ]);
  const count = (state) => lines.filter((line) => line.state === state).length;
  return [
    heading(
      'What works and what is missing',
      `Checked just now: ${count('works')} work, ${count('gap')} missing, ${count('broken')} broken, ${count('untested')} not tried. Run the scenarios to try the rest.`,
    ),
    h(
      'div',
      { class: 'panel scroll' },
      h(
        'table',
        {},
        h(
          'tr',
          {},
          ['State', 'Area', 'What', 'How we know', 'Who'].map((name) => h('th', {}, name)),
        ),
        lines.map((line) =>
          h(
            'tr',
            {},
            h('td', {}, stateWord(line.state)),
            h('td', { class: 'muted' }, line.area),
            h('td', {}, line.title),
            h(
              'td',
              {},
              line.evidence,
              line.next && ` ${line.next}`,
              line.where && h('div', { class: 'muted' }, line.where),
            ),
            h('td', {}, line.owner ?? ''),
          ),
        ),
      ),
    ),
    h(
      'h3',
      {},
      `API endpoints (${endpoints.filter(({ last }) => last).length} of ${endpoints.length} tried this session)`,
    ),
    h(
      'div',
      { class: 'panel scroll' },
      h(
        'table',
        {},
        h(
          'tr',
          {},
          ['Route', 'Does', 'Last answer'].map((name) => h('th', {}, name)),
        ),
        endpoints.map(({ method, path, summary, last }) =>
          h(
            'tr',
            {},
            h('td', {}, `${method} ${path}`),
            h('td', { class: 'muted' }, summary),
            h(
              'td',
              { class: last ? (last < 400 ? 'good' : 'warn') : 'muted' },
              last ?? 'not tried',
            ),
          ),
        ),
      ),
    ),
    h(
      'p',
      {},
      h(
        'a',
        { href: status.urls.docs, target: '_blank', rel: 'noreferrer' },
        'Open the API documentation (Swagger)',
      ),
    ),
    status.urls.mail
      ? h(
          'p',
          {},
          h(
            'a',
            { href: status.urls.mail, target: '_blank', rel: 'noreferrer' },
            'Open the mailbox the services send to (Mailpit)',
          ),
        )
      : h('p', { class: 'muted' }, 'Emails are written to the log of the service that sends them.'),
  ];
}

async function scenariosView() {
  const scenarios = await get('/api/scenarios');
  const live = status.mode.provider === 'openrouter';
  const run = (ids) =>
    act(async () => {
      const paid = scenarios.filter(({ id, paid: costs }) => costs && ids.includes(id)).length;
      if (
        live &&
        paid &&
        !confirm(
          `${paid} of these ask the real model: about $${(paid * 0.012).toFixed(2)} in all. Run?`,
        )
      )
        return;
      await post('/api/run', { ids });
      await refresh();
      await show();
    });
  const result = (id) => status.run?.results.find((found) => found.id === id);
  return [
    heading(
      'Scenarios',
      'Whole journeys through the running system. A failed check shows something that is missing or wrong.',
    ),
    h(
      'p',
      {},
      h(
        'button',
        {
          class: 'main',
          disabled: Boolean(status.run?.running),
          onclick: run(scenarios.map(({ id }) => id)),
        },
        'Run all',
      ),
    ),
    scenarios.map(({ id, title, about, paid }) => {
      const found = result(id);
      return h(
        'section',
        { class: 'panel' },
        h(
          'div',
          { class: 'row' },
          h('strong', {}, title),
          stateWord(found?.state),
          found?.ms ? h('span', { class: 'muted' }, seconds(found.ms)) : null,
          h(
            'button',
            { class: 'small', disabled: Boolean(status.run?.running), onclick: run([id]) },
            'Run',
          ),
          found?.reportId
            ? h(
                'button',
                { class: 'small', onclick: () => open('reports', found.reportId) },
                'Follow the report',
              )
            : null,
        ),
        h('div', { class: 'muted' }, about, live && paid ? ' Asks the real model.' : ''),
        found?.error
          ? h('p', { class: found.state === 'skipped' ? 'muted' : 'bad' }, found.error)
          : null,
        found?.checks
          ? h(
              'table',
              {},
              found.checks.map(({ name, ok, seen }) =>
                h(
                  'tr',
                  {},
                  h('td', { class: `state ${ok ? 'good' : 'bad'}` }, ok ? 'Yes' : 'No'),
                  h('td', {}, name),
                  h(
                    'td',
                    { class: 'muted' },
                    typeof seen === 'object' && seen
                      ? h('details', {}, h('summary', {}, 'what was seen'), code(seen))
                      : String(seen ?? ''),
                  ),
                ),
              ),
            )
          : null,
      );
    }),
  ];
}

const draft = { photos: [], uploads: {} };

/**
 * Sample pictures and your own files to choose from, three at most. `state` keeps what is
 * chosen: the report form's by default, or a form's own.
 */
function photoPicker(samples, state = draft, changed = () => {}) {
  const box = h('div', { class: 'photos' });
  const draw = () => {
    const choices = [
      ...Object.keys(state.uploads).map((name) => ({ image: name, label: name })),
      ...samples,
    ];
    box.replaceChildren(
      ...choices.map(({ image, label }) =>
        h(
          'button',
          {
            type: 'button',
            'aria-pressed': String(state.photos.includes(image)),
            onclick: () => {
              state.photos = state.photos.includes(image)
                ? state.photos.filter((other) => other !== image)
                : [...state.photos, image].slice(-3);
              draw();
              changed();
            },
          },
          h('img', {
            src: state.uploads[image] ?? `/photo?size=small&sample=${encodeURIComponent(image)}`,
            alt: '',
            loading: 'lazy',
          }),
          label.replaceAll('_', ' ').slice(0, 14),
        ),
      ),
    );
  };
  draw();
  const upload = h('input', {
    type: 'file',
    accept: 'image/jpeg,image/png,image/webp',
    multiple: true,
    onchange: async () => {
      for (const file of upload.files) {
        state.uploads[file.name] = await new Promise((resolve, reject) => {
          const reader = new FileReader();
          reader.onload = () => resolve(reader.result);
          reader.onerror = reject;
          reader.readAsDataURL(file);
        });
        state.photos = [...state.photos, file.name].slice(-3);
      }
      draw();
      changed();
    },
  });
  return h('div', {}, box, h('label', {}, 'Or your own photos', upload));
}

const chosenPhotos = () => draft.photos.map((name) => draft.uploads[name] ?? name);

async function sendView() {
  const samples = await get('/api/samples');
  const field = (label, node) => h('label', {}, label, node);
  const description = h('textarea', { rows: 3, dir: 'auto' });
  description.value = draft.description ?? 'Deep pothole in the middle of the road';
  const locale = h(
    'select',
    {},
    ['en', 'ar', 'fr'].map((value) => h('option', { value }, value)),
  );
  const lat = h('input', { inputmode: 'decimal' });
  const lng = h('input', { inputmode: 'decimal' });
  const answer = h('div', {});
  const place = (at) => {
    lat.value = at.lat;
    lng.value = at.lng;
  };
  if (draft.place) place(draft.place);
  else {
    // Without a free place the form still works: with typed coordinates, or outside.
    await get('/api/place').then(place, (error) =>
      answer.replaceChildren(h('p', { class: 'bad' }, error.message)),
    );
  }
  const placeButton = (label, at) =>
    h(
      'button',
      {
        type: 'button',
        class: 'small',
        onclick: act(async () => place(at ?? (await get('/api/place')))),
      },
      label,
    );
  return [
    heading(
      'Send a report',
      'As a resident, through the real API. Then follow it through the worker, the AI service and the databases.',
    ),
    h(
      'div',
      { class: 'panel' },
      h('strong', {}, 'Photos (1 to 3)'),
      h(
        'p',
        { class: 'muted' },
        'Tuning pictures only: the held-out ones stay unseen until the final evaluation.',
      ),
      photoPicker(samples),
      field('What the resident writes', description),
      field('App language', locale),
      h('div', { class: 'columns' }, field('Latitude', lat), field('Longitude', lng)),
      h(
        'p',
        { class: 'row' },
        placeButton('A place with nothing near'),
        placeButton('Next to the seeded pothole', { lat: 33.98105, lng: 35.63105 }),
        placeButton('Outside every municipality', { lat: 34.05, lng: 35.3 }),
      ),
      h(
        'button',
        {
          class: 'main',
          onclick: act(async () => {
            if (draft.photos.length === 0) throw new Error('Choose at least one photo.');
            Object.assign(draft, {
              description: description.value,
              place: { lat: lat.value, lng: lng.value },
            });
            const sent = await post('/api/report', {
              lat: lat.value,
              lng: lng.value,
              description: description.value,
              locale: locale.value,
              photos: chosenPhotos(),
            });
            if (sent.ok) return open('reports', sent.body.reportId);
            answer.replaceChildren(
              h('p', { class: 'bad' }, `The API refused it (${sent.status}).`),
              code(sent.body),
            );
          }),
        },
        'Send the report',
      ),
      answer,
    ),
  ];
}

function storedView({ db, table, rows }) {
  return h(
    'details',
    {},
    h(
      'summary',
      {},
      h('strong', {}, table),
      h(
        'span',
        { class: 'muted' },
        `${db === 'main' ? 'main database' : `database of ${db}`}, ${rows.length} rows`,
      ),
    ),
    rows.map(code),
  );
}

const MOVES = {
  reported: ['acknowledged', 'rejected'],
  acknowledged: ['in_progress', 'cant_fix'],
  in_progress: ['resolve', 'cant_fix'],
  resolved: ['in_progress'],
};

/** How far a report got: one card per program, with what it answered. */
function flowView(stages) {
  const goTo = (step) => () =>
    document.getElementById(`step-${step}`)?.scrollIntoView({ behavior: 'smooth', block: 'start' });
  return h(
    'ol',
    { class: 'flow', 'aria-label': 'How far the report got' },
    stages.map(({ name, state, says, step }) =>
      h(
        'li',
        {},
        h(
          'button',
          { class: `stage ${state}`, title: 'Show the details', onclick: goTo(step) },
          h('span', { class: 'row' }, h('strong', {}, name), stateWord(state)),
          h('span', { class: 'says', dir: 'auto' }, says),
        ),
      ),
    ),
  );
}

async function traceView(id) {
  const found = await get(`/api/trace?id=${encodeURIComponent(id)}`);
  if (!found) return h('p', {}, 'No such report.');
  const { report, issueId, stored } = found;
  const issue = stored.find(({ table }) => table === 'issue')?.rows[0];
  const events = stored.find(({ table }) => table === 'issue_event')?.rows ?? [];
  const step = (title, ...content) =>
    h('li', { id: /^\d/.test(title) ? `step-${title[0]}` : null }, h('h3', {}, title), content);
  const moves = MOVES[issue?.status] ?? [];
  const resolvePhotos = moves.includes('resolve') ? photoPicker(await get('/api/samples')) : null;
  return [
    flowView(found.stages),
    h(
      'ol',
      { class: 'steps' },
      step(
        '1. The resident sent',
        h(
          'div',
          { class: 'photos' },
          report.photos.map(({ path }) => photoOf(path)),
        ),
        h('p', { dir: 'auto' }, report.description ?? 'No text.'),
        h(
          'p',
          { class: 'muted' },
          `${report.ref_code}, ${time(report.created_at)}, app language ${report.locale}, status ${report.status}`,
        ),
        found.api.map((call) =>
          h('div', {}, `${call.method} ${call.path} → ${call.status} in ${seconds(call.ms)}`),
        ),
      ),
      step(
        '2. The queue handed it to the worker',
        found.jobs.length === 0
          ? h(
              'p',
              { class: 'muted' },
              'No job: nothing to process outside a municipality, or the job has expired.',
            )
          : null,
        found.jobs.map((job) =>
          h(
            'details',
            {},
            h(
              'summary',
              {},
              `Job ${job.id}`,
              h(
                'span',
                { class: job.failed ? 'bad' : 'good' },
                job.failed ??
                  (job.finishedAt
                    ? `done in ${seconds(job.finishedAt - job.startedAt)}`
                    : 'not finished'),
              ),
              h(
                'span',
                { class: 'muted' },
                job.startedAt ? `waited ${seconds(job.startedAt - job.addedAt)}` : '',
              ),
            ),
            code(job),
          ),
        ),
        report.last_error ? h('p', { class: 'bad' }, report.last_error) : null,
      ),
      step(
        '3. The backend asked the AI service',
        found.calls.length === 0
          ? h(
              'p',
              { class: 'muted' },
              'No recorded call. Calls are kept only while this console runs.',
            )
          : found.calls.map(callView),
      ),
      step(
        '4. The backend decided',
        issue
          ? [
              h(
                'p',
                {},
                `${issue.category}, ${issue.severity}, ${issue.status}, priority ${issue.priority_score}, +${issue.upvote_count}, `,
                issue.needs_review
                  ? h('span', { class: 'warn' }, 'needs review')
                  : 'no review needed',
                issue.field_role_id ? '' : ', no team',
              ),
              ['en', 'ar', 'fr'].map((language) =>
                h(
                  'p',
                  { dir: 'auto' },
                  `${language}: `,
                  issue[`title_${language}`] ?? h('span', { class: 'warn' }, 'missing'),
                ),
              ),
              events.map((event) =>
                h(
                  'details',
                  {},
                  h(
                    'summary',
                    {},
                    h('span', { class: 'muted' }, time(event.created_at)),
                    `${event.type}${event.to_status ? ` → ${event.to_status}` : ''}`,
                    h('span', { class: 'muted' }, event.data?.reason ?? `by ${event.actor_type}`),
                  ),
                  code(event.data),
                ),
              ),
            ]
          : h(
              'p',
              { class: 'muted' },
              report.status === 'unassigned'
                ? 'Unassigned: no municipality covers the place.'
                : 'Not decided yet.',
            ),
      ),
      step('5. What is stored', stored.map(storedView)),
      moves.length > 0
        ? step(
            '6. Act as the manager',
            resolvePhotos
              ? [
                  h(
                    'p',
                    { class: 'muted' },
                    'To resolve, choose the photo that proves the repair.',
                  ),
                  resolvePhotos,
                ]
              : null,
            h(
              'p',
              { class: 'row' },
              moves.map((action) =>
                h(
                  'button',
                  {
                    onclick: act(async () => {
                      if (action === 'resolve' && draft.photos.length === 0)
                        throw new Error('Choose a photo of the repair.');
                      const answer = await post('/api/move', {
                        issueId,
                        action,
                        photos: action === 'resolve' ? chosenPhotos() : [],
                      });
                      if (!answer.ok) throw new Error(pretty(answer.body));
                      await show();
                    }),
                  },
                  action.replaceAll('_', ' '),
                ),
              ),
            ),
          )
        : null,
      step(
        'Log lines that name it',
        found.logs.length === 0
          ? h('p', { class: 'muted' }, 'None.')
          : h(
              'pre',
              {},
              found.logs.map(({ service, line }) => `${service.padEnd(7)}${line}`).join('\n'),
            ),
      ),
    ),
  ];
}

async function reportsView() {
  const reports = await get('/api/reports');
  const selected = current.id ?? reports[0]?.id;
  return [
    heading(
      'Reports',
      'Each report from the phone to the database: what was sent, asked, answered, decided and stored.',
    ),
    h(
      'div',
      { class: 'split' },
      h(
        'div',
        { class: 'list' },
        reports.map((report) =>
          h(
            'button',
            {
              'aria-current': String(report.id === selected),
              onclick: () => open('reports', report.id),
            },
            h(
              'div',
              { dir: 'auto' },
              report.title_en ??
                report.title_ar ??
                report.title_fr ??
                report.description ??
                'No text',
            ),
            h(
              'div',
              { class: 'muted' },
              `${time(report.created_at)} ${report.category ?? ''} ${report.issue_status ?? report.status} `,
              report.needs_review ? h('span', { class: 'warn' }, 'review') : '',
            ),
          ),
        ),
      ),
      h('div', { class: 'panel' }, selected ? await traceView(selected) : 'No report yet.'),
    ),
  ];
}

async function callsView() {
  const calls = (await get('/api/calls')).reverse();
  return [
    heading(
      'Calls',
      'Everything the services said to each other since the console started, newest first. Open a call to see what was sent. Calls to the model show the full prompt.',
    ),
    h(
      'div',
      { class: 'panel' },
      calls.length === 0 ? 'Nothing yet: send a report or run a scenario.' : calls.map(callView),
    ),
  ];
}

// ---- ask the AI: a form for each endpoint ---------------------------------------------

const LOCALES = ['en', 'ar', 'fr'];

/** How a field's text becomes the value in the body, and back. */
const plain = { read: (value) => value ?? '', write: (value) => value };
const orNull = { read: (value) => value ?? '', write: (value) => value || null };
/** `undefined` takes the field out of the body. */
const optional = { read: (value) => value ?? '', write: (value) => value || undefined };
/** A text the contract keeps per language, written here in English alone. */
const english = { read: (text) => text?.en ?? '', write: (value) => ({ en: value }) };
const englishOrNull = { ...english, write: (value) => (value ? { en: value } : null) };

/**
 * What the form of each endpoint asks for. A path names the place in the body a field
 * fills ("candidates.0.title": the title of the first candidate); a list inside the list is
 * a row of fields side by side. What has no field here is changed in the body itself.
 */
function askForms(categories) {
  const text = (label, path, as = plain, rows = 0) => ({ kind: 'text', label, path, as, rows });
  const pick = (label, path, options) => ({ kind: 'pick', label, path, options });
  const many = (label, path, options) => ({ kind: 'many', label, path, options });
  const number = (label, path, nullable = false) => ({ kind: 'number', label, path, nullable });
  const date = (label, path) => ({ kind: 'date', label, path });
  const photos = (label, path) => ({ kind: 'photos', label, path });
  const part = (title) => ({ kind: 'part', title });
  const note = (words) => ({ kind: 'note', words });
  const category = (path) => pick('Category', path, categories);
  const title = (path) => text('Title (English)', path, english);
  return {
    '/analyze-report': [
      photos('Photos (1 to 3)', 'photoUrls'),
      text('What the resident wrote (empty: nothing)', 'description', orNull, 3),
      [
        pick('App language', 'locale', LOCALES),
        number('Latitude', 'location.lat'),
        number('Longitude', 'location.lng'),
      ],
    ],
    '/match-field-role': [
      [category('issue.category'), title('issue.title')],
      text('Description (English; empty: none)', 'issue.description', englishOrNull, 2),
      note('The teams to choose from are in the body, under "roles".'),
    ],
    '/translate': [
      text('Text', 'text', plain, 3),
      [pick('From', 'from', LOCALES), many('Into', 'to', LOCALES)],
    ],
    '/match-duplicate': [
      part('The new report'),
      photos('Its photos (1 to 3)', 'report.photoUrls'),
      [category('report.category'), title('report.title')],
      text('What its photo shows (optional)', 'report.sceneDescription', optional, 2),
      part('The open issue it is compared with'),
      photos('Its photos (1 to 3)', 'candidates.0.photoUrls'),
      [category('candidates.0.category'), title('candidates.0.title')],
      [
        number('Distance in metres', 'candidates.0.distanceMeters'),
        number('Age in hours', 'candidates.0.ageHours'),
        number('Likeness of the vectors (empty: none)', 'candidates.0.similarity', true),
      ],
      note('More open issues: add them in the body, under "candidates".'),
    ],
    '/verify-resolution': [
      [category('category'), title('title')],
      photos('Photos before the repair (1 to 3)', 'beforePhotoUrls'),
      photos('Photos after the repair (1 to 3)', 'afterPhotoUrls'),
    ],
    '/suggest-category': [
      text('What the resident typed', 'description', plain, 2),
      pick('App language', 'locale', LOCALES),
    ],
    '/summarize-digest': [
      [date('From', 'period.from'), date('To', 'period.to')],
      part('In this period'),
      [
        number('Reported', 'totals.reported'),
        number('Resolved', 'totals.resolved'),
        number('Open', 'totals.open'),
        number('Overdue', 'totals.overdue'),
      ],
      part('In the period before'),
      [number('Reported', 'previous.reported'), number('Resolved', 'previous.resolved')],
      number('Median hours to resolve (empty: unknown)', 'medianHoursToResolve', true),
      note('The lists (by category, overdue issues, hot spots) are in the body.'),
    ],
  };
}

const keysOf = (path) => path.split('.').map((key) => (/^\d+$/.test(key) ? Number(key) : key));
const getAt = (value, path) => keysOf(path).reduce((at, key) => at?.[key], value);

function setAt(value, path, to) {
  const keys = keysOf(path);
  const last = keys.pop();
  let at = value;
  for (const [index, key] of keys.entries()) {
    at[key] ??= typeof (keys[index + 1] ?? last) === 'number' ? [] : {};
    at = at[key];
  }
  if (to === undefined) delete at[last];
  else at[last] = to;
}

/** Kept while the page is open, so a look at another tab does not empty the form. */
const asking = { endpoint: null, bodies: {}, photos: {} };

/**
 * One field of the form. `start` is the value the body holds now; `write` puts a new one
 * into the body.
 */
function askField(field, start, write, { samples, photoBase, endpoint }) {
  const { kind, label, path } = field;
  const set = (value) => write(path, value);
  if (kind === 'part') return h('p', { class: 'part' }, field.title);
  if (kind === 'note') return h('p', { class: 'muted' }, field.words);
  if (kind === 'text') {
    const input = h(field.rows ? 'textarea' : 'input', { dir: 'auto', rows: field.rows || null });
    input.value = field.as.read(start);
    input.addEventListener('input', () => set(field.as.write(input.value)));
    return h('label', {}, label, input);
  }
  if (kind === 'pick') {
    const input = h(
      'select',
      {},
      field.options.map((value) => h('option', { value }, value)),
    );
    input.value = start ?? '';
    input.addEventListener('change', () => set(input.value));
    return h('label', {}, label, input);
  }
  if (kind === 'many') {
    const boxes = field.options.map((value) =>
      h('input', { type: 'checkbox', value, checked: (start ?? []).includes(value) }),
    );
    const chosen = () => set(boxes.filter((box) => box.checked).map((box) => box.value));
    return h(
      'div',
      { class: 'choices' },
      h('span', { class: 'muted' }, label),
      h(
        'div',
        { class: 'row' },
        boxes.map((box) => {
          box.addEventListener('change', chosen);
          return h('label', {}, box, ` ${box.value}`);
        }),
      ),
    );
  }
  if (kind === 'number') {
    const input = h('input', { inputmode: 'decimal' });
    input.value = start ?? '';
    input.addEventListener('input', () => {
      const typed = input.value.trim();
      if (typed === '') return field.nullable ? set(null) : undefined;
      if (Number.isFinite(Number(typed))) set(Number(typed));
    });
    return h('label', {}, label, input);
  }
  if (kind === 'date') {
    const input = h('input', { type: 'date' });
    input.value = start ?? '';
    input.addEventListener('input', () => input.value && set(input.value));
    return h('label', {}, label, input);
  }
  // Photos. The AI service takes links: a sample is served by this console, and a file of
  // your own is handed to the console first, which answers with its link.
  const state = (asking.photos[`${endpoint} ${path}`] ??= { photos: [], uploads: {}, links: {} });
  const changed = async () => {
    try {
      const links = [];
      for (const name of state.photos) {
        if (name in state.uploads) {
          state.links[name] ??= (await post('/api/ask-photo', { photo: state.uploads[name] })).url;
          links.push(state.links[name]);
        } else links.push(`${photoBase}/photo?sample=${encodeURIComponent(name)}`);
      }
      set(links.length > 0 ? links : ['{photo}']);
      notice(null);
    } catch (error) {
      notice(error.message);
    }
  };
  return h(
    'div',
    {},
    h('p', { class: 'part' }, label),
    photoPicker(samples, state, changed),
    h(
      'p',
      { class: 'muted' },
      'With nothing chosen the body keeps {photo}: the last photo a report brought in. Only tuning pictures are offered.',
    ),
  );
}

async function askView() {
  const [{ examples, categories, photoBase }, samples] = await Promise.all([
    get('/api/examples'),
    get('/api/samples'),
  ]);
  const forms = askForms(categories);
  const endpoint = h(
    'select',
    {},
    Object.keys(examples).map((path) => h('option', { value: path }, path)),
  );
  if (asking.endpoint in examples) endpoint.value = asking.endpoint;
  const body = h('textarea', { class: 'code', spellcheck: 'false' });
  const form = h('div', {});
  const answer = h('div', {});
  const keep = () => {
    asking.bodies[endpoint.value] = body.value;
  };
  body.addEventListener('input', keep);
  const write = (path, value) => {
    let json;
    try {
      json = JSON.parse(body.value);
      setAt(json, path, value);
    } catch {
      return notice(
        'The form cannot fill this body: it is not the JSON it expects. Use "Start again".',
      );
    }
    notice(null);
    body.value = pretty(json);
    keep();
  };
  const draw = () => {
    asking.endpoint = endpoint.value;
    body.value = asking.bodies[endpoint.value] ?? pretty(examples[endpoint.value]);
    let now = examples[endpoint.value];
    try {
      now = JSON.parse(body.value);
    } catch {
      // A body left broken: the form shows the example's values until it writes.
    }
    const about = { samples, photoBase, endpoint: endpoint.value };
    const fieldOf = (field) => askField(field, getAt(now, field.path ?? ''), write, about);
    form.replaceChildren(
      ...(forms[endpoint.value] ?? []).map((entry) =>
        Array.isArray(entry) ? h('div', { class: 'side' }, entry.map(fieldOf)) : fieldOf(entry),
      ),
    );
    answer.replaceChildren();
  };
  endpoint.addEventListener('change', draw);
  draw();
  return [
    heading(
      'Ask the AI service',
      'One question straight to the AI service, without the backend. The form fills the body; the body is what is sent, so anything can still be changed there by hand.',
    ),
    h(
      'div',
      { class: 'panel' },
      h('label', {}, 'Endpoint', endpoint),
      form,
      h('label', {}, 'Body', body),
      h(
        'p',
        { class: 'row' },
        h(
          'button',
          {
            class: 'main',
            onclick: act(async () => {
              const {
                sent,
                status: code_,
                ms,
                body: got,
              } = await post('/api/ask', {
                endpoint: endpoint.value,
                body: JSON.parse(body.value),
              });
              answer.replaceChildren(
                h(
                  'p',
                  {},
                  h('span', { class: `state ${code_ === 200 ? 'good' : 'bad'}` }, String(code_)),
                  ` in ${seconds(ms)}`,
                ),
                code(got),
                h('details', {}, h('summary', {}, 'What was sent'), code(sent)),
              );
            }),
          },
          'Ask',
        ),
        h(
          'button',
          {
            type: 'button',
            onclick: () => {
              delete asking.bodies[endpoint.value];
              for (const key of Object.keys(asking.photos)) {
                if (key.startsWith(`${endpoint.value} `)) delete asking.photos[key];
              }
              notice(null);
              draw();
            },
          },
          'Start again',
        ),
      ),
      answer,
    ),
  ];
}

// ---- ask the backend: a form for every endpoint the API describes ---------------------

/** Kept while the page is open: what was typed for each endpoint, and what answers named. */
const backendAsk = { chosen: null, as: {}, typed: {}, bodies: {}, photos: {}, id: null };
/** The newest `version` an answer carried, and the issue it belongs to. */
let lastVersion = null;

const CALLER_WORDS = {
  nobody: 'Nobody: no login and no device',
  resident: 'A resident: the device of the last report sent from here',
};
const callerWord = (who) => CALLER_WORDS[who] ?? `Staff: ${who}@demo.test`;

/** Every ID an answer names, in the order it names them. */
function idsIn(value, found = new Set()) {
  if (Array.isArray(value)) for (const item of value) idsIn(item, found);
  else if (value && typeof value === 'object') {
    for (const [key, item] of Object.entries(value)) {
      const isId = /^id$|Id$/.test(key) && key !== 'requestId' && typeof item === 'string';
      if (isId && item !== '(hidden)') found.add(item);
      else idsIn(item, found);
    }
  }
  return found;
}

async function backendView() {
  const [{ operations, tags, callers }, samples] = await Promise.all([
    get('/api/backend'),
    get('/api/samples'),
  ]);
  const keyOf = ({ method, path }) => `${method} ${path}`;
  const endpoint = h(
    'select',
    {},
    tags.map((tag) =>
      h(
        'optgroup',
        { label: tag },
        operations
          .filter((operation) => operation.tag === tag)
          .map((operation) =>
            h('option', { value: keyOf(operation) }, `${keyOf(operation)}: ${operation.summary}`),
          ),
      ),
    ),
  );
  if (operations.some((operation) => keyOf(operation) === backendAsk.chosen))
    endpoint.value = backendAsk.chosen;
  const caller = h(
    'select',
    {},
    callers.map((who) => h('option', { value: who }, callerWord(who))),
  );
  caller.addEventListener('change', () => {
    backendAsk.as[endpoint.value] = caller.value;
  });
  const body = h('textarea', { class: 'code', spellcheck: 'false' });
  body.addEventListener('input', () => {
    backendAsk.bodies[endpoint.value] = body.value;
  });
  const about = h('div', {});
  const form = h('div', {});
  const answer = h('div', {});
  let operation = null;
  let inputs = [];
  const pathInputs = () => inputs.filter(({ where }) => where === 'path');

  /** A body that asks for `version` gets the one last read of the issue the path names. */
  const withVersion = (text) => {
    try {
      const json = JSON.parse(text);
      const sameIssue = pathInputs().some(({ input }) => input.value === lastVersion?.id);
      if (!sameIssue || !json || !('version' in json)) return text;
      return pretty({ ...json, version: lastVersion.version });
    } catch {
      return text;
    }
  };

  const inputOf = ({ name, in: where, required, about: words, type, list, options }) => {
    const typed = (backendAsk.typed[endpoint.value] ??= {});
    const input =
      options && !list
        ? h(
            'select',
            {},
            ['', ...options].map((value) => h('option', { value }, value || '(not sent)')),
          )
        : h('input', { dir: 'auto', placeholder: list && options ? options.join(',') : type });
    input.value = typed[name] ?? (where === 'path' ? (backendAsk.id ?? '') : '');
    input.addEventListener('input', () => {
      typed[name] = input.value;
    });
    inputs.push({ name, where, input });
    const label = `${name} (${where}${required ? ', required' : ''}${list ? ', commas between values' : ''})`;
    return h('label', { title: words }, label, input);
  };

  const draw = () => {
    const key = endpoint.value;
    backendAsk.chosen = key;
    operation = operations.find((found) => keyOf(found) === key);
    caller.value = backendAsk.as[key] ?? operation.callAs;
    about.replaceChildren(
      h('p', { class: 'part' }, operation.summary),
      h('p', { class: 'muted' }, operation.about),
      h('p', {}, h('span', { class: 'muted' }, 'Access: '), operation.access),
      h(
        'details',
        {},
        h('summary', {}, 'Everything the API says about it'),
        code(operation.description),
      ),
    );
    inputs = [];
    const fields = operation.parameters.map(inputOf);
    const { kind, example, files } = operation.body ?? {};
    if (operation.body) body.value = withVersion(backendAsk.bodies[key] ?? pretty(example));
    form.replaceChildren(
      fields.length > 0 ? h('div', { class: 'side' }, fields) : '',
      kind === 'form'
        ? h('label', {}, 'Fields, as JSON: each one is sent as a field of the form', body)
        : kind
          ? h('label', {}, 'Body', body)
          : h('p', { class: 'muted' }, 'This endpoint takes no body.'),
      ...(files
        ? [
            h(
              'p',
              { class: 'part' },
              `Photos, sent as "${files.field}" (${files.min} to ${files.max})`,
            ),
            h('p', { class: 'muted' }, `${files.about} Only tuning pictures are offered.`),
            photoPicker(samples, (backendAsk.photos[key] ??= { photos: [], uploads: {} })),
          ]
        : []),
    );
    answer.replaceChildren();
  };
  endpoint.addEventListener('change', draw);
  draw();

  const useId = (id) => {
    backendAsk.id = id;
    for (const { input } of pathInputs()) input.value = id;
    if (operation.body) body.value = withVersion(body.value);
  };

  const send = act(async () => {
    const values = (wanted) =>
      Object.fromEntries(
        inputs
          .filter(({ where, input }) => where === wanted && input.value.trim() !== '')
          .map(({ name, input }) => [name, input.value.trim()]),
      );
    const question = {
      method: operation.method,
      path: operation.path,
      as: caller.value,
      params: values('path'),
      query: values('query'),
    };
    if (operation.body) {
      try {
        question.body = JSON.parse(body.value);
      } catch (error) {
        throw new Error(`The body is not JSON: ${error.message}`, { cause: error });
      }
    }
    const chosen = backendAsk.photos[endpoint.value];
    if (chosen) question.photos = chosen.photos.map((name) => chosen.uploads[name] ?? name);
    const got = await post('/api/backend', question);
    if (typeof got.body?.version === 'number' && typeof got.body.id === 'string') {
      lastVersion = { id: got.body.id, version: got.body.version };
      if (operation.body) body.value = withVersion(body.value);
    }
    const ids = [...idsIn(got.body)].slice(0, 40);
    answer.replaceChildren(
      h(
        'p',
        { class: 'row' },
        h('span', { class: `state ${got.status < 400 ? 'good' : 'bad'}` }, String(got.status)),
        `in ${seconds(got.ms)}, called as ${got.as === 'nobody' ? 'nobody' : callerWord(got.as)}`,
        got.requestId ? h('span', { class: 'muted' }, `x-request-id ${got.requestId}`) : null,
        got.retryAfter ? h('span', { class: 'warn' }, `retry-after ${got.retryAfter}`) : null,
        got.reportId
          ? h(
              'button',
              { class: 'small', onclick: () => open('reports', got.reportId) },
              'Follow the report',
            )
          : null,
      ),
      ids.length > 0
        ? h(
            'p',
            { class: 'row' },
            h(
              'span',
              { class: 'muted' },
              'Put an ID from this answer into the path of the next call:',
            ),
            ids.map((id) =>
              h('button', { type: 'button', class: 'small', onclick: () => useId(id) }, id),
            ),
          )
        : null,
      code(got.body),
      h('details', {}, h('summary', {}, 'What was sent'), code(got.sent)),
    );
  });

  return [
    heading(
      'Ask the backend',
      'One call to any endpoint of the API, read from its own description. The console signs in for you: the page never holds a token, a password or a device ID, and answers show them as (hidden). Every call is also listed under Calls.',
    ),
    h(
      'div',
      { class: 'panel' },
      h('label', {}, `Endpoint (${operations.length}, by tag)`, endpoint),
      about,
      h('label', {}, 'Call as', caller),
      form,
      h(
        'p',
        { class: 'row' },
        h('button', { class: 'main', onclick: send }, 'Send'),
        h(
          'button',
          {
            type: 'button',
            onclick: () => {
              for (const kept of ['as', 'typed', 'bodies', 'photos'])
                delete backendAsk[kept][endpoint.value];
              notice(null);
              draw();
            },
          },
          'Start again',
        ),
      ),
      answer,
    ),
  ];
}

const dbView = { table: null, filter: '', limit: 50 };

async function databaseView() {
  const databases = await get('/api/databases');
  const [db, table] = current.id?.split('/') ?? ['main', 'report'];
  if (dbView.table !== `${db}/${table}`)
    Object.assign(dbView, { table: `${db}/${table}`, filter: '' });
  const rows = await get(
    `/api/rows?db=${encodeURIComponent(db)}&table=${encodeURIComponent(table)}&limit=${dbView.limit}`,
  );
  const total = databases
    .find((found) => found.db === db)
    ?.tables.find(({ name }) => name === table);
  const text = (value) =>
    value !== null && typeof value === 'object' ? JSON.stringify(value) : String(value);
  const detail = h('div', {});
  const body = h('div', { class: 'scroll' });
  const count = h('span', { class: 'muted' });

  const showRow = (row) => {
    const photos = [
      ...(Array.isArray(row.photos) ? row.photos.map(({ path }) => path) : []),
      ...(table === 'issue_media' ? [row.path] : []),
    ];
    const reportId = table === 'report' ? row.id : row.report_id;
    detail.replaceChildren(
      h(
        'div',
        { class: 'panel' },
        h(
          'div',
          { class: 'row' },
          h('strong', {}, `One row of ${table}`),
          reportId
            ? h(
                'button',
                { class: 'small', onclick: () => open('reports', reportId) },
                'Follow this report',
              )
            : null,
          h('button', { class: 'small', onclick: () => detail.replaceChildren() }, 'Close'),
        ),
        photos.length > 0 ? h('div', { class: 'photos' }, photos.map(photoOf)) : null,
        h(
          'table',
          { class: 'fields' },
          Object.entries(row).map(([name, value]) =>
            h(
              'tr',
              {},
              h('th', { scope: 'row' }, name),
              h(
                'td',
                { dir: 'auto' },
                value === null
                  ? h('span', { class: 'muted' }, 'null')
                  : typeof value === 'object'
                    ? code(value)
                    : String(value),
              ),
            ),
          ),
        ),
      ),
    );
    detail.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
  };

  const filter = h('input', {
    type: 'search',
    placeholder: 'Only rows that contain…',
    'aria-label': 'Filter rows',
  });
  filter.value = dbView.filter;
  const draw = () => {
    dbView.filter = filter.value;
    const wanted = rows.filter((row) =>
      JSON.stringify(row).toLowerCase().includes(filter.value.toLowerCase()),
    );
    count.textContent = `Showing ${wanted.length} of the newest ${rows.length}; the table holds ${total?.count ?? rows.length}.`;
    body.replaceChildren(
      wanted.length === 0
        ? h(
            'p',
            { class: 'muted' },
            rows.length === 0 ? 'The table is empty.' : 'No row contains that.',
          )
        : h(
            'table',
            { class: 'rows' },
            h(
              'tr',
              {},
              h('th', {}, ''),
              Object.keys(rows[0]).map((name) => h('th', {}, name)),
            ),
            wanted.map((row) =>
              h(
                'tr',
                { onclick: () => showRow(row) },
                h('td', {}, h('button', { class: 'small' }, 'Open')),
                Object.values(row).map((value) =>
                  h(
                    'td',
                    { title: text(value) },
                    value === null ? h('span', { class: 'muted' }, 'null') : text(value),
                  ),
                ),
              ),
            ),
          ),
    );
  };
  filter.addEventListener('input', draw);
  draw();

  const limit = h(
    'select',
    { 'aria-label': 'Rows to load' },
    [50, 200, 500].map((value) => h('option', { value: String(value) }, `Newest ${value}`)),
  );
  limit.value = String(dbView.limit);
  limit.addEventListener('change', () => {
    dbView.limit = Number(limit.value);
    void show();
  });

  return [
    heading(
      'Databases',
      'Everything that is stored, read-only. The main database holds reports and accounts; each municipality has its own. Open a row to see it in full.',
    ),
    h(
      'div',
      { class: 'split' },
      h(
        'div',
        { class: 'list' },
        databases.map((database) => [
          h('h3', {}, database.db === 'main' ? 'Main database' : `Municipality ${database.db}`),
          database.tables.map(({ name, count: size }) =>
            h(
              'button',
              {
                'aria-current': String(database.db === db && name === table),
                onclick: () => open('database', `${database.db}/${name}`),
              },
              `${name} `,
              h('span', { class: 'muted' }, String(size)),
            ),
          ),
        ]),
      ),
      h(
        'div',
        {},
        detail,
        h(
          'div',
          { class: 'panel' },
          h(
            'div',
            { class: 'row' },
            h('strong', {}, table),
            filter,
            limit,
            h('button', { onclick: act(show) }, 'Reload'),
          ),
          h('p', {}, count),
          body,
        ),
      ),
    ),
  ];
}

async function queuesView() {
  if (!status.queues) return [heading('Queues', 'Redis does not answer.')];
  const name = current.id ?? 'report-processing';
  const jobs = await get(`/api/jobs?queue=${encodeURIComponent(name)}`);
  const columns = ['waiting', 'active', 'delayed', 'completed', 'failed'];
  return [
    heading(
      'Queues',
      'Work the API and the worker leave for later. Delayed includes the recurring sweeps.',
    ),
    h(
      'div',
      { class: 'panel scroll' },
      h(
        'table',
        {},
        h(
          'tr',
          {},
          ['Queue', ...columns].map((column) => h('th', {}, column)),
        ),
        status.queues.map((queue) =>
          h(
            'tr',
            {},
            h(
              'td',
              {},
              h(
                'button',
                { class: 'small', onclick: () => open('queues', queue.name) },
                queue.name,
              ),
              queue.processed ? '' : h('span', { class: 'warn' }, ' nobody processes it'),
            ),
            columns.map((column) =>
              h(
                'td',
                { class: column === 'failed' && queue.counts[column] ? 'bad' : '' },
                String(queue.counts[column] ?? 0),
              ),
            ),
          ),
        ),
      ),
    ),
    h(
      'div',
      { class: 'panel' },
      h('strong', {}, `Latest jobs in ${name}`),
      jobs.length === 0 ? h('p', { class: 'muted' }, 'None.') : null,
      jobs.map((job) =>
        h(
          'details',
          {},
          h(
            'summary',
            {},
            h('span', { class: 'muted' }, time(job.addedAt)),
            String(job.id).slice(0, 60),
            h(
              'span',
              { class: job.failed ? 'bad' : 'muted' },
              job.failed ?? JSON.stringify(job.result ?? 'not finished').slice(0, 90),
            ),
          ),
          code(job),
        ),
      ),
    ),
  ];
}

async function logsView() {
  const lines = await get('/api/logs');
  const service = h(
    'select',
    {},
    ['all', 'ai', 'api', 'worker'].map((value) => h('option', { value }, value)),
  );
  const search = h('input', { type: 'search', placeholder: 'Only lines that contain…' });
  const problems = h('input', { type: 'checkbox' });
  const output = h('pre', { class: 'logs' });
  const draw = () => {
    const wanted = lines.filter(
      (entry) =>
        (service.value === 'all' || entry.service === service.value) &&
        entry.line.toLowerCase().includes(search.value.toLowerCase()) &&
        (!problems.checked || /\b(WARN|ERROR|FATAL)\b|"level":[4-6]0/.test(entry.line)),
    );
    output.textContent =
      wanted
        .map((entry) => `${time(entry.at)} ${entry.service.padEnd(7)}${entry.line}`)
        .join('\n') || 'No lines.';
    output.scrollTop = output.scrollHeight;
  };
  for (const input of [service, search, problems]) input.addEventListener('input', draw);
  queueMicrotask(draw);
  return [
    heading(
      'Logs',
      'The last 2 000 lines of the three programs. An ID from a report finds its lines.',
    ),
    h(
      'div',
      { class: 'row' },
      service,
      search,
      h('label', {}, problems, ' Warnings and errors only'),
      h('button', { onclick: act(show) }, 'Reload'),
    ),
    output,
  ];
}

const VIEWS = {
  gaps: ['Gaps', gapsView],
  scenarios: ['Scenarios', scenariosView],
  send: ['Send a report', sendView],
  reports: ['Reports', reportsView],
  calls: ['Calls', callsView],
  ask: ['Ask the AI', askView],
  backend: ['Ask the backend', backendView],
  database: ['Databases', databaseView],
  queues: ['Queues', queuesView],
  logs: ['Logs', logsView],
};

// ---- navigation ----------------------------------------------------------------------

function open(name, id) {
  location.hash = id ? `${name}/${id}` : name;
}

async function show() {
  const [name, ...rest] = decodeURIComponent(location.hash.slice(1)).split('/');
  const wanted = { name: name in VIEWS ? name : 'gaps', id: rest.join('/') || null };
  const moved = wanted.name !== current?.name;
  current = wanted;
  $('tabs').replaceChildren(
    ...Object.entries(VIEWS).map(([key, [label]]) =>
      h(
        'button',
        { 'aria-current': key === current.name ? 'page' : null, onclick: () => open(key) },
        label,
      ),
    ),
  );
  if (moved) $('view').replaceChildren(h('p', { class: 'muted' }, 'Loading…'));
  try {
    const content = await VIEWS[current.name][1]();
    if (current !== wanted) return;
    $('view').replaceChildren(...[content].flat(Infinity).filter(Boolean));
  } catch (error) {
    if (current === wanted)
      $('view').replaceChildren(
        h('p', { class: 'bad' }, `This page could not be loaded: ${error.message}`),
      );
  }
}

async function refresh() {
  try {
    status = await get('/api/state');
    drawHeader();
  } catch {
    notice('The console itself does not answer. Is server.mjs still running?');
  }
}

window.addEventListener('hashchange', () => {
  notice(null);
  void show();
});

/** What the open page depends on; it is drawn again only when this changes. */
const fingerprint = () =>
  JSON.stringify([
    status?.calls,
    // A page drawn while a service was still starting is drawn again once it is up.
    Object.values(status?.services ?? {}).map((service) => service.healthy),
    status?.run,
    status?.queues?.map(({ counts }) => counts.completed),
  ]);
const LIVE = new Set(['scenarios', 'reports', 'calls', 'gaps', 'queues']);

await refresh();
await show();
let last = fingerprint();
const POLL_MS = 2000;

async function poll() {
  if (document.hidden) return;
  await refresh();
  // Something is open or being read: leave it alone.
  const busy =
    $('view').querySelector('details[open], [aria-pressed="true"]') || String(getSelection());
  if (fingerprint() === last || !LIVE.has(current.name) || busy) return;
  last = fingerprint();
  await show();
}

// The next question is asked only after the last one was answered, so requests cannot pile
// up on a slow link.
(async function keepPolling() {
  for (;;) {
    await new Promise((resolve) => setTimeout(resolve, POLL_MS));
    await poll().catch(() => {});
  }
})();
