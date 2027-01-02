import { intlLocales, type Locale } from "@/i18n/config";

/**
 * A date with its year. The app's short date leaves the year out, which misleads for
 * something that may be more than a year old: a report nobody covers, the oldest open issue.
 */
export const fullDate = (locale: Locale, iso: string) => new Intl.DateTimeFormat(intlLocales[locale], { year: "numeric", month: "short", day: "numeric" }).format(new Date(iso));
