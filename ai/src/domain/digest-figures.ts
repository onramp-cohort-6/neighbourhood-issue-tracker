import { CORE_LOCALES } from '@nit/shared';
import { numbersIn } from './number-grounding.js';
import type {
  SummarizeDigestRequest,
  SummarizeDigestResponse,
} from '../contract/summarize-digest.js';

/**
 * THE FIGURES OF A DIGEST
 *
 * The few figures that follow from the ones the backend sent (a difference, a share,
 * the length of the period) are worked out here, in code, and handed to the model
 * ready to copy. The model is never asked to calculate: arithmetic is where a model
 * invents numbers. The same list is what the finished text is checked against.
 */
export interface DigestFigures {
  periodDays: number;
  /** Against the period before. Null when there was none. */
  change: {
    reported: { direction: 'up' | 'down' | 'unchanged'; by: number; percent: number | null };
    resolved: { direction: 'up' | 'down' | 'unchanged'; by: number; percent: number | null };
  } | null;
  /** Issues resolved for every 100 reported. Null when none was reported. */
  resolvedPer100Reported: number | null;
  medianDaysToResolve: number | null;
}

const DAY_MS = 86_400_000;

function change(now: number, before: number) {
  const by = Math.abs(now - before);
  return {
    direction:
      now > before ? ('up' as const) : now < before ? ('down' as const) : ('unchanged' as const),
    by,
    // A change from zero has no percentage.
    percent: before === 0 ? null : Math.round((by / before) * 100),
  };
}

export function digestFigures(request: SummarizeDigestRequest): DigestFigures {
  const { totals, previous, medianHoursToResolve } = request;
  const days = Math.round(
    (Date.parse(request.period.to) - Date.parse(request.period.from)) / DAY_MS,
  );
  return {
    periodDays: Math.max(1, days + 1),
    change: previous && {
      reported: change(totals.reported, previous.reported),
      resolved: change(totals.resolved, previous.resolved),
    },
    resolvedPer100Reported:
      totals.reported === 0 ? null : Math.round((totals.resolved / totals.reported) * 100),
    medianDaysToResolve:
      medianHoursToResolve === null ? null : Math.round((medianHoursToResolve / 24) * 10) / 10,
  };
}

/**
 * Every number the digest's text may contain: the figures sent, the ones derived
 * above, the day, month and year of the period's two dates, and any number inside
 * an issue title or an area name that was sent.
 */
export function allowedNumbers(request: SummarizeDigestRequest): number[] {
  const figures = digestFigures(request);
  const dates = [request.period.from, request.period.to].flatMap((date) =>
    date.split('-').map(Number),
  );
  const numbers: (number | null | undefined)[] = [
    ...Object.values(request.totals),
    request.previous?.reported,
    request.previous?.resolved,
    request.medianHoursToResolve,
    ...request.byCategory.flatMap((row) => [row.reported, row.resolved]),
    ...request.overdueIssues.map((issue) => issue.daysOpen),
    ...request.hotspots.map((spot) => spot.reported),
    figures.periodDays,
    figures.change?.reported.by,
    figures.change?.reported.percent,
    figures.change?.resolved.by,
    figures.change?.resolved.percent,
    figures.resolvedPer100Reported,
    // "71 for every 100": the 100 is part of how that figure is said.
    figures.resolvedPer100Reported === null ? null : 100,
    figures.medianDaysToResolve,
    ...dates,
    // A name that was sent may carry a number of its own: "Route 51", "Sector 3".
    ...request.overdueIssues.flatMap((issue) => Object.values(issue.title).flatMap(numbersIn)),
    ...request.hotspots.flatMap((spot) => numbersIn(spot.area)),
  ];
  return [...new Set(numbers.filter((value): value is number => typeof value === 'number'))];
}

/** A period in which nothing was reported, nothing resolved and nothing is waiting. */
export function isQuietPeriod(request: SummarizeDigestRequest): boolean {
  const { reported, resolved, open, overdue } = request.totals;
  return reported + resolved + open + overdue === 0 && request.overdueIssues.length === 0;
}

/** The digest of a quiet period. Fixed text: there is nothing for a model to say. */
export function quietDigest(): SummarizeDigestResponse {
  return {
    headline: {
      en: 'No reports this period',
      ar: 'لا توجد بلاغات في هذه الفترة',
      fr: 'Aucun signalement sur cette période',
    },
    summary: {
      en: 'Residents reported no new issue during this period, and no issue is waiting to be handled.',
      ar: 'لم يبلّغ السكان عن أي مشكلة جديدة خلال هذه الفترة، ولا توجد مشكلات بانتظار المعالجة.',
      fr: "Les habitants n'ont signalé aucun nouveau problème pendant cette période, et aucun problème n'est en attente de traitement.",
    },
    highlights: [],
  };
}

/** A request may carry titles of 2 000 characters; a highlight holds 500. */
const TITLE_SHOWN = 200;

function shortTitle(title: string): string {
  // By character, not by code unit: half an emoji must not end a title.
  const characters = [...title];
  if (characters.length <= TITLE_SHOWN) return title;
  return `${characters
    .slice(0, TITLE_SHOWN - 1)
    .join('')
    .trimEnd()}…`;
}

/**
 * A digest made of the figures alone, with no model: labels and numbers. It is what
 * the service answers when it runs without a model, and it shows the least a digest
 * can be. "Label: number" is used on purpose: it needs no plural and no agreement,
 * which a template gets wrong in Arabic and French.
 */
export function templateDigest(request: SummarizeDigestRequest): SummarizeDigestResponse {
  if (isQuietPeriod(request)) return quietDigest();
  const { reported, resolved, open, overdue } = request.totals;
  return {
    headline: {
      en: `New reports: ${reported}. Resolved: ${resolved}.`,
      ar: `بلاغات جديدة: ${reported}. تم حلّها: ${resolved}.`,
      fr: `Nouveaux signalements : ${reported}. Résolus : ${resolved}.`,
    },
    summary: {
      en: `From ${request.period.from} to ${request.period.to}. New reports: ${reported}. Resolved: ${resolved}. Still open: ${open}. Overdue: ${overdue}.`,
      ar: `من ${request.period.from} إلى ${request.period.to}. بلاغات جديدة: ${reported}. تم حلّها: ${resolved}. ما زالت مفتوحة: ${open}. متأخرة: ${overdue}.`,
      fr: `Du ${request.period.from} au ${request.period.to}. Nouveaux signalements : ${reported}. Résolus : ${resolved}. Encore ouverts : ${open}. En retard : ${overdue}.`,
    },
    highlights: request.overdueIssues.slice(0, 3).map((issue) => {
      // Each label with its own colon: French puts a space before it.
      const days = { en: 'days open:', ar: 'أيام منذ فتحها:', fr: 'jours depuis son ouverture :' };
      const text: SummarizeDigestResponse['headline'] = {};
      for (const locale of CORE_LOCALES) {
        const title = issue.title[locale];
        if (title) text[locale] = `${shortTitle(title)} (${days[locale]} ${issue.daysOpen})`;
      }
      return { text, refCodes: [issue.refCode] };
    }),
  };
}
