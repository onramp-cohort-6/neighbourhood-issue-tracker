/** Recorded calls, and everything known about one report from the phone to the map. */
import { apiCalls } from './backend.mjs';
import { logs, processState } from './services.mjs';
import { job, jobs, main, rowsWhere, shared } from './store.mjs';

const KEEP = 600;
/** Every HTTP call the services reported, oldest first. */
export const calls = [];

export function record(call) {
  // Asked while somebody had stopped the AI service here: expected to fail, and no finding.
  const aiStopped = Boolean(call.error) && call.from !== 'ai' && !processState('ai').running;
  calls.push({ ...call, aiStopped });
  if (calls.length > KEEP) calls.shift();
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

/** The cost OpenRouter reported for the calls recorded since the console started. */
export const costUsd = () =>
  calls.reduce((sum, { response }) => sum + (Number(response?.usage?.cost) || 0), 0);

export async function trace(reportId) {
  const [report] = await rowsWhere('main', 'report', 'id', reportId);
  if (!report) return null;
  const { municipality_id: municipalityId, issue_id: issueId } = report;

  const reportJob = await job(shared.QUEUES.reportProcessing, reportId);
  const checks = issueId
    ? (await jobs(shared.QUEUES.verification)).filter(({ data }) => data.issueId === issueId)
    : [];
  // The API's request ID travels in every job it leads to, and from there into the calls.
  const requestIds = new Set(
    [reportJob, ...checks].map((found) => found?.data.requestId).filter(Boolean),
  );
  const own = calls.filter((call) => requestIds.has(call.requestId) || call.jobId === reportId);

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
  return {
    report,
    issueId,
    municipalityId,
    api: apiCalls.filter(
      (call) =>
        requestIds.has(call.requestId) ||
        (issueId && call.method !== 'GET' && call.path.includes(issueId)),
    ),
    jobs: [reportJob, ...checks].filter(Boolean),
    calls: callTree(own),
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
