import { describe, expect, it } from 'vitest';
import { toLocalizedColumns, toLocalizedText } from './localized.js';

describe('multilingual column mapping', () => {
  it('puts the core languages in their columns and the rest in the JSON column', () => {
    expect(toLocalizedColumns({ en: 'Roads', ar: 'طرقات', hy: 'Ճանապարհներ' })).toEqual({
      en: 'Roads',
      ar: 'طرقات',
      fr: null,
      i18n: { hy: 'Ճանապարհներ' },
    });
  });

  it('reads the columns back into one object, leaving out empty languages', () => {
    expect(toLocalizedText({ en: 'Roads', ar: null, fr: '', i18n: { hy: 'Ճանապարհներ' } })).toEqual(
      { en: 'Roads', hy: 'Ճանապարհներ' },
    );
  });

  it('never lets the JSON column override a core language column', () => {
    expect(toLocalizedText({ en: 'Roads', ar: null, fr: null, i18n: { en: 'Streets' } })).toEqual({
      en: 'Roads',
    });
  });

  it('survives a round trip', () => {
    const text = { en: 'Roads', ar: 'طرقات', fr: 'Routes', hy: 'Ճանապարհներ' };

    expect(toLocalizedText(toLocalizedColumns(text))).toEqual(text);
  });
});
