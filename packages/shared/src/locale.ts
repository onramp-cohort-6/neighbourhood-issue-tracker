import { z } from 'zod';

/**
 * LANGUAGES
 *
 * Core languages each have their own database column (`<field>_en`, `<field>_ar`,
 * `<field>_fr`). Every other language lives together in one JSON column
 * (`<field>_i18n`), so adding a language is one line here and needs no migration.
 */
export const CORE_LOCALES = ['en', 'ar', 'fr'] as const;
export type CoreLocale = (typeof CORE_LOCALES)[number];

/** Languages beyond the core three, e.g. 'hy' (Armenian). Add a code here to support it. */
export const EXTRA_LOCALES: readonly string[] = [];

export const SUPPORTED_LOCALES: readonly string[] = [...CORE_LOCALES, ...EXTRA_LOCALES];
export type Locale = string;

export const DEFAULT_LOCALE: CoreLocale = 'ar';

/** When the wanted language is missing, try these in order. */
export const FALLBACK_LOCALES: readonly CoreLocale[] = ['ar', 'en', 'fr'];

const RTL_LOCALES = new Set(['ar', 'he', 'fa', 'ur']);

export function isSupportedLocale(value: string): boolean {
  return SUPPORTED_LOCALES.includes(value);
}

export function isCoreLocale(value: string): value is CoreLocale {
  return (CORE_LOCALES as readonly string[]).includes(value);
}

/** Right-to-left script: the frontend flips the layout. */
export function isRtl(locale: Locale): boolean {
  return RTL_LOCALES.has(locale);
}

/**
 * A piece of content in several languages, keyed by language code:
 * `{ "en": "Pothole", "ar": "حفرة", "fr": "Nid-de-poule" }`.
 * Any language may be missing; at least one is always present.
 */
export type LocalizedText = { [locale: string]: string | undefined } & {
  [L in CoreLocale]?: string;
};

export const LOCALIZED_TEXT_MAX_LENGTH = 2000;

const translation = z.string().trim().min(1).max(LOCALIZED_TEXT_MAX_LENGTH);

/**
 * Validates multilingual input. Send only the languages you have: the translation
 * model fills in the rest. Fails with:
 * - `UNSUPPORTED_LANGUAGE` for a key that is not a supported language code
 * - `AT_LEAST_ONE_LANGUAGE` when no language is given
 */
export const localizedTextSchema = z
  .object({
    en: translation.optional(),
    ar: translation.optional(),
    fr: translation.optional(),
  })
  .catchall(translation)
  .superRefine((value, ctx) => {
    const locales = Object.keys(value).filter((locale) => value[locale] !== undefined);
    for (const locale of locales) {
      if (!isSupportedLocale(locale)) {
        ctx.addIssue({
          code: 'custom',
          path: [locale],
          message: `Unsupported language "${locale}"`,
          params: { code: 'UNSUPPORTED_LANGUAGE', supported: [...SUPPORTED_LOCALES] },
        });
      }
    }
    if (locales.length === 0) {
      ctx.addIssue({
        code: 'custom',
        message: 'At least one language is required',
        params: { code: 'AT_LEAST_ONE_LANGUAGE', supported: [...SUPPORTED_LOCALES] },
      });
    }
  })
  .meta({
    description:
      'Text in several languages, keyed by language code. Send the languages you have; the rest are machine-translated.',
    example: { en: 'Pothole', ar: 'حفرة' },
    // Rules a JSON schema cannot express; the API docs list them with their codes.
    'x-rules': [
      { rule: 'at least one language', code: 'AT_LEAST_ONE_LANGUAGE' },
      { rule: 'keys are supported language codes', code: 'UNSUPPORTED_LANGUAGE' },
    ],
  });

/** Languages that have a value. */
export function presentLocales(text: LocalizedText): Locale[] {
  return Object.keys(text).filter((locale) => {
    const value = text[locale];
    return value !== undefined && value.trim() !== '';
  });
}

/** Languages from `targets` that still have no value. */
export function missingLocales(
  text: LocalizedText,
  targets: readonly Locale[] = SUPPORTED_LOCALES,
): Locale[] {
  const present = new Set(presentLocales(text));
  return targets.filter((locale) => !present.has(locale));
}

/**
 * The text to show for a language: the wanted language, else the fallback chain,
 * else whatever exists. Returns which language was actually used, so the UI can
 * set the right text direction.
 */
export function pickLocalized(
  text: LocalizedText,
  locale: Locale,
): { value: string; locale: Locale } | null {
  const present = presentLocales(text);
  const chosen = [locale, ...FALLBACK_LOCALES, ...present].find((candidate) =>
    present.includes(candidate),
  );
  if (chosen === undefined) return null;
  return { value: text[chosen] as string, locale: chosen };
}
