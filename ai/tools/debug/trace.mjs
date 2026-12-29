/** Recorded calls, and everything known about one report from the phone to the map. */
import { apiCalls } from './backend.mjs';
import { logs, processState, spent } from './services.mjs';
import { job, jobs, main, rowsWhere, shared } from './store.mjs';

const KEEP = 600;
/** The HTTP calls the services reported, oldest first: the newest 600. */
export const calls = [];
let seen = 0;
/** How many calls were reported since the console started, the forgotten ones included. */
export const callsSeen = () => seen;

export function record(call) {
  // Asked while somebody had stopped the AI service here: expected to fail, and no finding.
  const aiStopped = Boolean(call.error) && call.from !== 'ai' && !processState('ai').running;
  calls.push({ ...call, aiStopped });
  if (calls.length > KEEP) calls.shift();
  // Counted apart from the list, so that forgetting an old call does not lower the total.
  seen += 1;
  spent.usd += Number(call.response?.usage?.cost) || 0;
}

const HOST_NAMES = [
  [/^https:\/\/openrouter\.ai\//, 'model'],
  [/\/v1\/media\//, 'photo'],
];
/** What a call is for: `photo`, `model`, or the AI endpoint it asks. */
export function kindOf(call) {
  return HOST_NAMES.find(([pattern]) => pattern.test(call.url))?.[1] ?? new URL(call.url).pathname;
}

/** Calls as a tree: what the AI service did sits under the question that caused it. */
export function callTree(selected = calls) {
  const view = (call) => ({
    ...call,
    kind: kindOf(call),
    children: calls.filter((child) => child.parentId === call.id).map(view),
  });
  const known = new Set(calls.map((call) => call.id));
  return selected.filter((call) => !known.has(call.parentId)).map(view);
}

/** The cost OpenRouter reported for every call since the console started. */
export const costUsd = () => spent.usd;

const PUBLIC_STATUSES = ['reported', 'acknowledged', 'in_progress', 'resolved'];
const OUTCOMES = {
  created: 'Created a new issue',
  upvoted: 'Added it to an issue that was already open',
  rejected: 'Created the issue as rejected',
  skipped: 'Skipped: it was handled before',
};
const flat = (tree) => tree.flatMap((call) => [call, ...flat(call.children)]);
const stage = (name, state, says, step) => ({ name, state, says, step });

/**
 * The journey as one line per program: how far the report got and what each one answered.
 * `step` is the section of the page that holds the details.
 */
function stagesOf({ report, issue, joined, indexed, intake, reportJob, tree }) {
  const waiting = report.status === 'received';
  const outside = report.status === 'unassigned';
  const asked = tree.filter((call) => call.from !== 'ai');
  const model = flat(tree).filter((call) => call.kind === 'model');
  const cost = model.reduce((sum, { response }) => sum + (Number(response?.usage?.cost) || 0), 0);
  const stateOf = (list) => (list.every((call) => call.status === 200) ? 'done' : 'failed');
  const photos = report.photos.length;

  const queue = () => {
    if (outside) return ['skipped', 'Not queued: there is nothing to process'];
    if (reportJob?.startedAt) {
      return ['done', `Waited ${reportJob.startedAt - reportJob.addedAt} ms for the worker`];
    }
    if (reportJob) return ['waiting', 'Waiting for the worker'];
    return waiting
      ? ['waiting', 'No job yet: the sweep picks it up within two minutes']
      : ['done', 'The job is no longer kept'];
  };
  const worker = () => {
    if (outside) return ['skipped', 'Nothing to do'];
    if (report.last_error) return ['failed', report.last_error];
    if (reportJob?.finishedAt && !reportJob.failed) {
      const took = ((reportJob.finishedAt - reportJob.startedAt) / 1000).toFixed(1);
      return ['done', `${OUTCOMES[reportJob.result?.result] ?? 'Done'}, in ${took} s`];
    }
    if (reportJob?.failed) return ['failed', reportJob.failed];
    if (reportJob?.startedAt) return ['running', 'Working on it'];
    return waiting ? ['waiting', 'Not started'] : ['done', 'Handled'];
  };
  const ai = () => {
    if (outside) return ['skipped', 'Not asked'];
    if (asked.length > 0) {
      const answers = asked.map((call) => `${call.kind} ${call.status ?? call.error}`);
      return [stateOf(asked), answers.join(', ')];
    }
    return waiting
      ? ['waiting', 'Not asked yet']
      : ['skipped', 'No call recorded: calls are kept only while the console runs'];
  };
  const modelStage = () => {
    if (model.length > 0) {
      const price = cost ? `, $${cost.toFixed(4)}` : '';
      return [stateOf(model), `${model.length} calls to OpenRouter${price}`];
    }
    if (asked.length > 0) return ['skipped', 'Not asked: fixed rules or a reused answer'];
    return waiting ? ['waiting', 'Not asked yet'] : ['skipped', 'Not asked'];
  };
  const database = () => {
    if (outside) return ['done', 'Only the report row, in the main database'];
    if (!issue) return ['waiting', 'No issue yet'];
    const what = `${issue.category}, ${issue.severity}, ${issue.status}`;
    if (joined) return ['done', `+1 on issue ${issue.ref_code} (${what})`];
    const review = issue.needs_review ? ', needs review' : '';
    return ['done', `Issue ${issue.ref_code}: ${what}${review}`];
  };
  const visible = () => {
    if (!issue)
      return outside ? ['skipped', 'No issue to show'] : ['waiting', 'Nothing to show yet'];
    if (!indexed) return ['running', 'Waiting for the copy to the public index'];
    return PUBLIC_STATUSES.includes(indexed.status)
      ? ['done', 'Residents can see it']
      : ['skipped', `Hidden from residents: ${indexed.status}`];
  };

  const text = report.description ? ' and a text' : ', no text';
  const answered = intake ? `Answered ${intake.status} in ${intake.ms} ms. ` : '';
  const place = outside ? 'no municipality covers the place' : `for ${report.municipality_id}`;
  return [
    stage(
      'Resident',
      'done',
      `${photos} photo${photos === 1 ? '' : 's'}${text}, app language ${report.locale}`,
      1,
    ),
    stage('API', 'done', `${answered}Stored as ${report.ref_code}, ${place}`, 1),
    stage('Queue', ...queue(), 2),
    stage('Worker', ...worker(), 2),
    stage('AI service', ...ai(), 3),
    stage('Model', ...modelStage(), 3),
    stage('Database', ...database(), 5),
    stage('Public list', ...visible(), 5),
  ];
}

export async function trace(reportId) {
  const [report] = await rowsWhere('main', 'report', 'id', reportId);
  if (!report) return null;
  const { municipality_id: municipalityId, issue_id: issueId } = report;

  // The first job carries the report's ID. When it is lost or fails, the worker's sweep
  // queues the report again as `<report>-retry-<attempts so far>`: the newest job counts.
  const retry = `${reportId}-retry-`;
  const queued = shared.QUEUES.reportProcessing;
  const reportJobs = (
    await Promise.all([
      job(queued, reportId),
      ...Array.from({ length: (report.attempts ?? 0) + 1 }, (_, n) => job(queued, retry + n)),
    ])
  ).filter(Boolean);
  const reportJob = reportJobs.at(-1) ?? null;
  const checks = issueId
    ? (await jobs(shared.QUEUES.verification)).filter(({ data }) => data.issueId === issueId)
    : [];
  // The API's request ID travels in every job it leads to, and from there into the calls.
  const requestIds = new Set(
    [...reportJobs, ...checks].map((found) => found.data.requestId).filter(Boolean),
  );
  const own = calls.filter(
    (call) =>
      requestIds.has(call.requestId) ||
      call.jobId === reportId ||
      String(call.jobId ?? '').startsWith(retry),
  );

  const stored = [{ db: 'main', table: 'report', rows: [report] }];
  if (issueId) {
    const from = async (db, table, column) =>
      stored.push({ db, table, rows: await rowsWhere(db, table, column, issueId) });
    await from(municipalityId, 'issue', 'id');
    await from(municipalityId, 'issue_report', 'issue_id');
    await from(municipalityId, 'issue_media', 'issue_id');
    await from(municipalityId, 'issue_event', 'issue_id');
    await from(municipalityId, 'outbox', 'aggregate_id');
    await from('main', 'issue_index', 'issue_id');
  }
  const words = [reportId, issueId, ...requestIds].filter(Boolean);
  const api = apiCalls.filter(
    (call) =>
      requestIds.has(call.requestId) ||
      (issueId && call.method !== 'GET' && call.path.includes(issueId)),
  );
  const tree = callTree(own);
  const rowsOf = (table) => stored.find((entry) => entry.table === table)?.rows ?? [];
  return {
    report,
    issueId,
    municipalityId,
    stages: stagesOf({
      report,
      issue: rowsOf('issue')[0],
      joined: rowsOf('issue_report').some((row) => row.report_id === reportId && !row.original),
      indexed: rowsOf('issue_index')[0],
      intake: api.find((call) => call.method === 'POST' && call.path === '/v1/reports'),
      reportJob,
      tree,
    }),
    api,
    jobs: [...reportJobs, ...checks],
    calls: tree,
    stored,
    logs: logs.filter(({ line }) => words.some((word) => line.includes(word))),
  };
}

export const recentReports = () =>
  main(
    `select r.id, r.ref_code, r.status, r.description, r.locale, r.created_at, r.issue_id,
            r.municipality_id, r.attempts, r.last_error, r.photos,
            i.status as issue_status, i.category, i.severity, i.needs_review, i.upvote_count,
            i.title_en, i.title_ar, i.title_fr
     from report r
     left join issue_index i on i.issue_id = r.issue_id and i.municipality_id = r.municipality_id
     order by r.created_at desc limit 60`,
  );
