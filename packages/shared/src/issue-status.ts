/**
 * Issue lifecycle. One definition, three users: the API rejects bad moves (422),
 * the dashboard shows only the allowed buttons, and the worker uses it when the
 * AI rejects or merges a report.
 */
export const ISSUE_STATUSES = [
  'reported',
  'acknowledged',
  'in_progress',
  'resolved',
  'rejected',
  'duplicate',
  'cant_fix',
] as const;
export type IssueStatus = (typeof ISSUE_STATUSES)[number];

const TRANSITIONS: Record<IssueStatus, readonly IssueStatus[]> = {
  reported: ['acknowledged', 'rejected', 'duplicate'],
  acknowledged: ['in_progress', 'duplicate', 'cant_fix'],
  in_progress: ['resolved', 'cant_fix'],
  // Reopen. The 7-day window is a time rule, enforced by the issues service.
  resolved: ['in_progress'],
  rejected: [],
  duplicate: [],
  cant_fix: [],
};

export const REOPEN_WINDOW_DAYS = 7;

export function allowedTransitions(from: IssueStatus): readonly IssueStatus[] {
  return TRANSITIONS[from];
}

export function canTransition(from: IssueStatus, to: IssueStatus): boolean {
  return TRANSITIONS[from].includes(to);
}

/** Open issues are the ones staff still have to act on. */
export function isOpen(status: IssueStatus): boolean {
  return status === 'reported' || status === 'acknowledged' || status === 'in_progress';
}
