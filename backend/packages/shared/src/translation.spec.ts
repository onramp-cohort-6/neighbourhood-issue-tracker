import { describe, expect, it } from 'vitest';
import { localizedTextSchema, missingLocales, pickLocalized } from './locale.js';
import { applyHumanEdit, completeTranslations, type Translator } from './translation.js';
import { toValidationIssues } from './validation.js';

/** Records what it was asked and "translates" by tagging the text. */
function fakeTranslator(fail: string[] = []) {
  const calls: { text: string; from: string; to: readonly string[] }[] = [];
  const translator: Translator = {
    async translate(input) {
      calls.push(input);
      const result: Record<string, string> = {};
      for (const locale of input.to) {
        if (!fail.includes(locale)) result[locale] = `[${locale}] ${input.text}`;
      }
      return result;
    },
  };
  return { translator, calls };
}

describe('pickLocalized', () => {
  it('returns the wanted language when it exists', () => {
    expect(pickLocalized({ en: 'Pothole', fr: 'Nid-de-poule' }, 'fr')).toEqual({
      value: 'Nid-de-poule',
      locale: 'fr',
    });
  });

  it('falls back to Arabic, then English, and says which language it used', () => {
    expect(pickLocalized({ en: 'Pothole', ar: 'حفرة' }, 'fr')).toEqual({
      value: 'حفرة',
      locale: 'ar',
    });
    expect(pickLocalized({ en: 'Pothole' }, 'fr')).toEqual({ value: 'Pothole', locale: 'en' });
  });

  it('returns null when there is no text at all', () => {
    expect(pickLocalized({}, 'en')).toBeNull();
  });
});

describe('completeTranslations', () => {
  it('translates only the missing languages and marks them as machine translated', async () => {
    const { translator, calls } = fakeTranslator();

    const result = await completeTranslations(
      { text: { ar: 'حفرة' }, machineTranslated: [] },
      translator,
    );

    expect(calls).toEqual([{ text: 'حفرة', from: 'ar', to: ['en', 'fr'] }]);
    expect(result.text).toEqual({ ar: 'حفرة', en: '[en] حفرة', fr: '[fr] حفرة' });
    expect(result.machineTranslated).toEqual(['en', 'fr']);
  });

  it('does not call the model when nothing is missing', async () => {
    const { translator, calls } = fakeTranslator();
    const complete = { text: { en: 'a', ar: 'b', fr: 'c' }, machineTranslated: [] };

    expect(await completeTranslations(complete, translator)).toBe(complete);
    expect(calls).toEqual([]);
  });

  it('translates from text a person wrote, not from an earlier machine translation', async () => {
    const { translator, calls } = fakeTranslator();

    await completeTranslations(
      { text: { ar: 'ترجمة آلية', en: 'Written by a person' }, machineTranslated: ['ar'] },
      translator,
    );

    expect(calls[0]).toMatchObject({ text: 'Written by a person', from: 'en', to: ['fr'] });
  });

  it('leaves a language missing when the model could not translate it', async () => {
    const { translator } = fakeTranslator(['fr']);

    const result = await completeTranslations(
      { text: { en: 'Pothole' }, machineTranslated: [] },
      translator,
    );

    expect(missingLocales(result.text)).toEqual(['fr']);
    expect(result.machineTranslated).toEqual(['ar']);
  });
});

describe('applyHumanEdit', () => {
  it('replaces a machine translation and stops treating it as machine translated', () => {
    const result = applyHumanEdit(
      { text: { ar: 'حفرة', en: 'Hole', fr: 'Trou' }, machineTranslated: ['en', 'fr'] },
      { en: 'Pothole' },
    );

    expect(result.text).toEqual({ ar: 'حفرة', en: 'Pothole', fr: 'Trou' });
    expect(result.machineTranslated).toEqual(['fr']);
  });
});

describe('localizedTextSchema', () => {
  it('accepts a single language and trims it', () => {
    expect(localizedTextSchema.parse({ ar: '  حفرة ' })).toEqual({ ar: 'حفرة' });
  });

  it('rejects an empty object with AT_LEAST_ONE_LANGUAGE', () => {
    const result = localizedTextSchema.safeParse({});

    expect(result.success).toBe(false);
    if (!result.success) {
      expect(toValidationIssues(result.error, {})).toMatchObject([
        { path: '', code: 'AT_LEAST_ONE_LANGUAGE' },
      ]);
    }
  });

  it('rejects a language that is not supported with UNSUPPORTED_LANGUAGE', () => {
    const input = { en: 'Pothole', xx: 'Loch' };
    const result = localizedTextSchema.safeParse(input);

    expect(result.success).toBe(false);
    if (!result.success) {
      expect(toValidationIssues(result.error, input)).toMatchObject([
        { path: 'xx', code: 'UNSUPPORTED_LANGUAGE' },
      ]);
    }
  });
});
