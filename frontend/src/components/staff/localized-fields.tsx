"use client";

import { locales, type Locale } from "@/i18n/config";
import { useT } from "@/i18n/provider";
import type { LocalizedText } from "@/lib/api/types";

export type Names = Record<Locale, string>;

export const namesOf = (text?: LocalizedText): Names => ({ en: text?.en ?? "", ar: text?.ar ?? "", fr: text?.fr ?? "" });

const filled = (names: Names, keep: (language: Locale) => boolean = () => true): LocalizedText =>
  Object.fromEntries(locales.filter(language => names[language].trim() && keep(language)).map(language => [language, names[language].trim()]));

/** Only the languages that were filled in: a reader of another language gets one of these. */
export const toLocalized = (names: Names): LocalizedText => filled(names);

/**
 * Only the languages a person rewrote, or undefined when none was. For a text the API translates:
 * a language that is sent counts as a person's from then on, and is never translated again.
 */
export function rewritten(names: Names, before: LocalizedText): LocalizedText | undefined {
  const changed = filled(names, language => names[language].trim() !== (before[language] ?? "").trim());
  return Object.keys(changed).length > 0 ? changed : undefined;
}

/**
 * The languages a saved text has and the form left empty. Where the API rewrites only the languages
 * it is sent (teams, areas), such a language would stay as it was, so the form must not pass for saved.
 */
export const emptied = (names: Names, before?: LocalizedText): Locale[] => locales.filter(language => before?.[language]?.trim() && !names[language].trim());

export const hasText = (names: Names) => locales.some(language => names[language].trim());

type Props = { label: string; value: Names; onChange: (value: Names) => void; maxLength: number; multiline?: boolean };

/** One text in English, Arabic and French. At least one is needed. */
export function LocalizedFields({ label, value, onChange, maxLength, multiline }: Props) {
  const t = useT();
  return locales.map(language => {
    const shared = { value: value[language], maxLength, dir: language === "ar" ? "rtl" : "ltr", lang: language } as const;
    return (
      <label key={language}>{label} ({t(`language.${language}`)})
        {multiline
          ? <textarea rows={2} {...shared} onChange={event => onChange({ ...value, [language]: event.target.value })}/>
          : <input {...shared} onChange={event => onChange({ ...value, [language]: event.target.value })}/>}
      </label>
    );
  });
}
