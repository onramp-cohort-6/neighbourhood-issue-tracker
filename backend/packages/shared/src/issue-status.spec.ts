import { describe, expect, it } from 'vitest';
import { ISSUE_STATUSES, allowedTransitions, canTransition, isOpen } from './issue-status.js';

describe('issue status machine', () => {
  it('follows the happy path reported -> acknowledged -> in_progress -> resolved', () => {
    expect(canTransition('reported', 'acknowledged')).toBe(true);
    expect(canTransition('acknowledged', 'in_progress')).toBe(true);
    expect(canTransition('in_progress', 'resolved')).toBe(true);
  });

  it('does not allow skipping straight to resolved', () => {
    expect(canTransition('reported', 'resolved')).toBe(false);
    expect(canTransition('acknowledged', 'resolved')).toBe(false);
  });

  it('allows reopening a resolved issue', () => {
    expect(allowedTransitions('resolved')).toEqual(['in_progress']);
  });

  it('treats rejected, duplicate and cant_fix as terminal', () => {
    for (const status of ['rejected', 'duplicate', 'cant_fix'] as const) {
      expect(allowedTransitions(status)).toEqual([]);
    }
  });

  it('never allows a move to the same status', () => {
    for (const status of ISSUE_STATUSES) {
      expect(canTransition(status, status)).toBe(false);
    }
  });

  it('knows which statuses are open', () => {
    expect(ISSUE_STATUSES.filter(isOpen)).toEqual(['reported', 'acknowledged', 'in_progress']);
  });
});
