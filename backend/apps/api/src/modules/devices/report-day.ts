const SECONDS_PER_DAY = 86_400;

export interface ReportDay {
  /** Calendar date in the report time zone, `YYYY-MM-DD`. Keys the daily counter. */
  day: string;
  /** Next midnight in the report time zone. */
  resetsAt: Date;
  /** Whole seconds until `resetsAt`, at least 1. Sent as `Retry-After`. */
  secondsLeft: number;
}

/**
 * The report day `now` falls in. On the two nights a year when Lebanon changes clocks the
 * day is 23 or 25 hours long and `resetsAt` can be off by up to an hour; the counter itself
 * is keyed by date, so it still resets at the right moment.
 */
export function reportDay(now: Date, timeZone: string): ReportDay {
  const parts = Object.fromEntries(
    new Intl.DateTimeFormat('en-CA', {
      timeZone,
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
      hour: '2-digit',
      minute: '2-digit',
      second: '2-digit',
      hourCycle: 'h23',
    })
      .formatToParts(now)
      .map(({ type, value }) => [type, value]),
  );

  const secondsIntoDay =
    Number(parts.hour) * 3600 + Number(parts.minute) * 60 + Number(parts.second);
  const secondsLeft = Math.max(1, SECONDS_PER_DAY - secondsIntoDay);
  const wholeSecond = Math.floor(now.getTime() / 1000) * 1000;

  return {
    day: `${parts.year}-${parts.month}-${parts.day}`,
    resetsAt: new Date(wholeSecond + secondsLeft * 1000),
    secondsLeft,
  };
}
