/**
 * What the AI thinks the photos of a fix show, compared with the photos of the report.
 * An opinion for a manager to read: it never changes an issue.
 *
 * - resolved: the same place, and the problem is gone
 * - partly_resolved: the same place; part is fixed and part remains
 * - not_resolved: the same place; the problem is there as before
 * - different_place: the photos of the fix do not show the place of the report
 * - cannot_tell: the photos allow no verdict. Never means "probably fine".
 */
export const RESOLUTION_VERDICTS = [
  'resolved',
  'partly_resolved',
  'not_resolved',
  'different_place',
  'cannot_tell',
] as const;
export type ResolutionVerdict = (typeof RESOLUTION_VERDICTS)[number];
