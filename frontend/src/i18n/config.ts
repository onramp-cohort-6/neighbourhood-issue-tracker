export const locales = ["en", "ar", "fr"] as const;
export type Locale = (typeof locales)[number];

export const defaultLocale: Locale = "en";
export const localeCookie = "NEXT_LOCALE";

export const localeNames: Record<Locale, string> = { en: "English", ar: "العربية", fr: "Français" };
export const directions: Record<Locale, "ltr" | "rtl"> = { en: "ltr", ar: "rtl", fr: "ltr" };

/** BCP 47 tags for `Intl`. Arabic keeps Western digits, which is what Lebanese users expect. */
export const intlLocales: Record<Locale, string> = { en: "en-US", ar: "ar-LB-u-nu-latn", fr: "fr-FR" };

export function hasLocale(value: string): value is Locale {
  return (locales as readonly string[]).includes(value);
}

/** Picks the best supported locale from an `Accept-Language` header. */
export function matchLocale(header: string | null): Locale {
  if (!header) return defaultLocale;
  const requested = header
    .split(",")
    .map(part => {
      const [tag, quality] = part.trim().split(";q=");
      return { language: tag.toLowerCase().split("-")[0], quality: quality ? Number(quality) : 1 };
    })
    .filter(item => !Number.isNaN(item.quality))
    .sort((a, b) => b.quality - a.quality);
  return requested.find(item => hasLocale(item.language))?.language as Locale | undefined ?? defaultLocale;
}

/** Replaces the locale prefix of a path, e.g. `/en/resident` -> `/ar/resident`. */
export function switchLocalePath(pathname: string, locale: Locale): string {
  const [, first, ...rest] = pathname.split("/");
  const tail = hasLocale(first) ? rest : [first, ...rest].filter(Boolean);
  return `/${[locale, ...tail].join("/")}`;
}
