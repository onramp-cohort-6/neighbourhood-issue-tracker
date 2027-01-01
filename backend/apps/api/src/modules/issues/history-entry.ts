import {
  DECIDED_BY,
  ISSUE_CATEGORIES,
  answerMetaSchema,
  isIssueEventReason,
  type IssueEvent,
  type IssueEventAi,
  type StaffRole,
} from '@nit/shared';

/** A history row as the repository reads it. `data` is whatever the writer stored. */
export interface HistoryRow {
  id: number;
  type: IssueEvent['type'];
  fromStatus: IssueEvent['fromStatus'];
  toStatus: IssueEvent['toStatus'];
  actorType: IssueEvent['actorType'];
  actorId: string | null;
  note: string | null;
  data: Record<string, unknown>;
  createdAt: Date;
}

/** Who may read what the AI said. Everyone else gets the outcome without it. */
const READS_THE_AI: readonly StaffRole[] = ['municipality_manager', 'master_admin'];

/**
 * One history entry as the API returns it. `data` is free-form in the database, so each
 * field is read only when it has the shape its writer gives it; anything else is null.
 */
export function historyEntry(event: HistoryRow, role: StaffRole): IssueEvent {
  const { data } = event;
  return {
    id: event.id,
    type: event.type,
    fromStatus: event.fromStatus,
    toStatus: event.toStatus,
    actorType: event.actorType,
    actorId: event.actorId,
    note: event.note,
    reason: isIssueEventReason(data.reason) ? data.reason : null,
    category: event.type === 'classified' ? oneOf(ISSUE_CATEGORIES, data.category) : null,
    fieldRoleId:
      event.type === 'assigned' && typeof data.fieldRoleId === 'string' ? data.fieldRoleId : null,
    matchedBy: oneOf(DECIDED_BY, data.matchedBy),
    edited: event.type === 'edited' ? editedLanguages(data.edited) : null,
    ai: READS_THE_AI.includes(role) ? saidByTheAi(data) : null,
    at: event.createdAt.toISOString(),
  };
}

/** Null when no model answered and the entry has no confidence or verdict to show. */
function saidByTheAi(data: Record<string, unknown>): IssueEventAi | null {
  const meta = answerMetaSchema.safeParse(data.ai);
  const model = meta.success ? meta.data.model : null;
  const confidence =
    typeof data.confidence === 'number' && data.confidence >= 0 && data.confidence <= 1
      ? data.confidence
      : null;
  const verdict = typeof data.verdict === 'string' ? data.verdict : null;
  if (model === null && confidence === null && verdict === null) return null;
  return {
    confidence,
    model,
    promptVersion: meta.success ? meta.data.promptVersion : null,
    verdict,
  };
}

/** The languages a staff member rewrote, per field; empty lists when the entry has none. */
function editedLanguages(value: unknown): NonNullable<IssueEvent['edited']> {
  const fields = (typeof value === 'object' && value !== null ? value : {}) as Record<
    string,
    unknown
  >;
  const languages = (list: unknown) =>
    Array.isArray(list) ? list.filter((item): item is string => typeof item === 'string') : [];
  return { title: languages(fields.title), description: languages(fields.description) };
}

function oneOf<T extends string>(allowed: readonly T[], value: unknown): T | null {
  return (allowed as readonly unknown[]).includes(value) ? (value as T) : null;
}
