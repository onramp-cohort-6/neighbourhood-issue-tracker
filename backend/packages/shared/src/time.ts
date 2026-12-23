/** Durations in milliseconds, so "days * 86_400_000" is written once. */
export const HOUR_MS = 3_600_000;
export const DAY_MS = 24 * HOUR_MS;

/** The moment `hours` from now (negative: in the past). */
export function hoursFromNow(hours: number, now: number = Date.now()): Date {
  return new Date(now + hours * HOUR_MS);
}

/** The moment `days` from now (negative: in the past). */
export function daysFromNow(days: number, now: number = Date.now()): Date {
  return new Date(now + days * DAY_MS);
}
