import {
  SUPPORTED_LOCALES,
  missingLocales,
  pickLocalized,
  presentLocales,
  type Locale,
  type LocalizedText,
} from './locale.js';

/**
 * The translation model, as the backend sees it. The AI package implements this.
 *
 * Must never throw. A language it could not translate is simply left out of the
 * result, and stays missing until the next attempt.
 */
export interface Translator {
  translate(input: {
    text: string;
    from: Locale;
    to: readonly Locale[];
  }): Promise<{ [locale: string]: string | undefined }>;
}

/** A multilingual value plus which of its languages the model wrote. */
export interface TranslatedText {
  text: LocalizedText;
  /** Languages filled by the translation model, not by a person. */
  machineTranslated: Locale[];
}

/**
 * Fills in the languages nobody entered.
 *
 * The source is always text a person wrote (never a machine translation, so errors
 * do not compound), preferring the fallback order. Languages a person entered are
 * never overwritten.
 */
export async function completeTranslations(
  current: TranslatedText,
  translator: Translator,
  targets: readonly Locale[] = SUPPORTED_LOCALES,
): Promise<TranslatedText> {
  const missing = missingLocales(current.text, targets);
  if (missing.length === 0) return current;

  const machine = new Set(current.machineTranslated);
  const humanText: LocalizedText = {};
  for (const locale of presentLocales(current.text)) {
    if (!machine.has(locale)) humanText[locale] = current.text[locale];
  }
  const source = pickLocalized(humanText, '') ?? pickLocalized(current.text, '');
  if (source === null) return current;

  const translated = await translator.translate({
    text: source.value,
    from: source.locale,
    to: missing,
  });

  const text: LocalizedText = { ...current.text };
  for (const locale of missing) {
    const value = translated[locale]?.trim();
    if (value) {
      text[locale] = value;
      machine.add(locale);
    }
  }
  return { text, machineTranslated: [...machine] };
}

/**
 * Applies a person's edit of some languages. This is how staff correct a title, a
 * description or a bad translation.
 *
 * - The languages sent are replaced, and are a person's from now on: a translation run
 *   never touches them.
 * - The other languages a person wrote stay as they are.
 * - The other languages the model wrote are dropped: they said what the old text said.
 *   `completeTranslations` writes them again, from a person's text.
 */
export function applyHumanEdit(current: TranslatedText, edit: LocalizedText): TranslatedText {
  const edited = presentLocales(edit);
  if (edited.length === 0) return current;
  const machine = new Set(current.machineTranslated);
  const text: LocalizedText = {};
  for (const locale of presentLocales(current.text)) {
    if (!machine.has(locale)) text[locale] = current.text[locale];
  }
  for (const locale of edited) text[locale] = edit[locale]?.trim();
  return { text, machineTranslated: [] };
}
