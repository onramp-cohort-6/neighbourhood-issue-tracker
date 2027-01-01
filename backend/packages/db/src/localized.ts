import { isCoreLocale, presentLocales, type LocalizedText, type TranslatedText } from '@nit/shared';

/**
 * HOW A MULTILINGUAL FIELD IS STORED
 *
 * For a field called `name`, a table has five columns:
 *
 *   name_en    text         English
 *   name_ar    text         Arabic
 *   name_fr    text         French
 *   name_i18n  jsonb        every other language: { "hy": "...", "ku": "..." }
 *   name_mt    text[]       languages filled by the translation model, e.g. {en,fr}
 *
 * The three core languages are real columns so they can be indexed, searched and
 * sorted. Any further language goes in the JSON column, so supporting a new
 * language never needs a migration. `name_mt` lets an admin see which translations
 * a person has not checked yet, and stops the model overwriting a person's text.
 *
 * In the schema, declare them like the `municipality.name*` columns in
 * `main/schema.ts`, with a CHECK that at least one language is present.
 */
export interface LocalizedColumns {
  en: string | null;
  ar: string | null;
  fr: string | null;
  i18n: Record<string, string>;
}

/** Database columns -> the `{ en, ar, fr, ... }` object the API returns. */
export function toLocalizedText(columns: LocalizedColumns): LocalizedText {
  const text: LocalizedText = {};
  if (columns.en) text.en = columns.en;
  if (columns.ar) text.ar = columns.ar;
  if (columns.fr) text.fr = columns.fr;
  for (const [locale, value] of Object.entries(columns.i18n ?? {})) {
    if (value && !isCoreLocale(locale)) text[locale] = value;
  }
  return text;
}

/** The `{ en, ar, fr, ... }` object from the API -> database columns. */
export function toLocalizedColumns(text: LocalizedText): LocalizedColumns {
  const i18n: Record<string, string> = {};
  for (const locale of presentLocales(text)) {
    if (!isCoreLocale(locale)) i18n[locale] = text[locale] as string;
  }
  return { en: text.en ?? null, ar: text.ar ?? null, fr: text.fr ?? null, i18n };
}

/** The five columns of a multilingual field named `P`, as Drizzle names them on a row. */
export type LocalizedRow<P extends string> = {
  [K in `${P}En` | `${P}Ar` | `${P}Fr`]: string | null;
} & {
  [K in `${P}I18n`]: Record<string, string>;
};

/** A row's multilingual field `prefix` -> the `{ en, ar, fr, ... }` the API returns. */
export function localizedFrom<P extends string>(row: LocalizedRow<P>, prefix: P): LocalizedText {
  // The parameter type checks the columns at the call site; inside, they are read by name.
  const columns = row as unknown as Record<string, unknown>;
  return toLocalizedText({
    en: columns[`${prefix}En`] as string | null,
    ar: columns[`${prefix}Ar`] as string | null,
    fr: columns[`${prefix}Fr`] as string | null,
    i18n: columns[`${prefix}I18n`] as Record<string, string>,
  });
}

/**
 * The columns to write for the multilingual field `prefix`. `machineTranslated` lists
 * the languages the model filled; empty when a person wrote every language sent.
 */
export function localizedSet<P extends string>(
  prefix: P,
  text: LocalizedText,
  machineTranslated: string[] = [],
): LocalizedRow<P> & { [K in `${P}Mt`]: string[] } {
  const columns = toLocalizedColumns(text);
  return {
    [`${prefix}En`]: columns.en,
    [`${prefix}Ar`]: columns.ar,
    [`${prefix}Fr`]: columns.fr,
    [`${prefix}I18n`]: columns.i18n,
    [`${prefix}Mt`]: machineTranslated,
  } as LocalizedRow<P> & { [K in `${P}Mt`]: string[] };
}

/** A row's multilingual field `prefix`, with the languages the model filled. */
export function translatedFrom<P extends string>(
  row: LocalizedRow<P> & { [K in `${P}Mt`]: string[] },
  prefix: P,
): TranslatedText {
  const machineTranslated = (row as unknown as Record<string, string[]>)[`${prefix}Mt`] ?? [];
  return { text: localizedFrom(row, prefix), machineTranslated };
}
