/** Statuses in which staff can still check an issue; the other ones are final or already handled. */
const OPEN = ["reported", "acknowledged", "in_progress"];

/**
 * Whether an issue is hidden from residents because nobody has checked it yet.
 * A report rejected automatically is held back too, but it is not waiting for anybody: its status says what happened.
 */
export function awaitsCheck(issue: { heldBack: boolean; status: string }): boolean {
  return issue.heldBack && OPEN.includes(issue.status);
}
