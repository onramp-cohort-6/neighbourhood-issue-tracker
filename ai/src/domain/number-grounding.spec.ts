import { describe, expect, it } from 'vitest';
import { numbersIn, ungroundedNumbers, westernDigits } from './number-grounding.js';

describe('westernDigits', () => {
  it('rewrites Arabic-Indic and Persian digits and leaves the rest alone', () => {
    expect(westernDigits('٤٢ بلاغاً و ۱۷ محلولة, 5 ouverts')).toBe(
      '42 بلاغاً و 17 محلولة, 5 ouverts',
    );
  });

  it('rewrites the Arabic decimal and thousands separators', () => {
    expect(westernDigits('١٢٫٥ و ١٬٢٥٠')).toBe('12.5 و 1,250');
  });
});

describe('ungroundedNumbers', () => {
  const allowed = [42, 30, 20, 7, 12.5, 1250, 2026, 12, 14];

  it('accepts a text whose numbers were all supplied', () => {
    expect(ungroundedNumbers('42 new reports and 30 resolved in 7 days.', allowed)).toEqual([]);
  });

  it('finds a number that was not supplied, as it was written', () => {
    expect(ungroundedNumbers('42 new reports, 31 resolved.', allowed)).toEqual(['31']);
  });

  it('finds every such number, not only the first', () => {
    expect(ungroundedNumbers('43 reports, 31 resolved, 42 open', allowed)).toEqual(['43', '31']);
  });

  it('reads Arabic-Indic digits', () => {
    expect(ungroundedNumbers('تم تسجيل ٤٢ بلاغاً وحل ٣٠ منها', allowed)).toEqual([]);
    expect(ungroundedNumbers('تم تسجيل ٤٣ بلاغاً', allowed)).toEqual(['43']);
  });

  it('reads a percentage as its number, with either percent sign', () => {
    expect(ungroundedNumbers('up 20% on last week', allowed)).toEqual([]);
    expect(ungroundedNumbers('ارتفاع بنسبة ٢٠٪', allowed)).toEqual([]);
    expect(ungroundedNumbers('up 25% on last week', allowed)).toEqual(['25']);
  });

  it('reads a decimal written with a point, a comma or the Arabic separator', () => {
    expect(ungroundedNumbers('12.5 hours', allowed)).toEqual([]);
    expect(ungroundedNumbers('12,5 heures', allowed)).toEqual([]);
    expect(ungroundedNumbers('١٢٫٥ ساعة', allowed)).toEqual([]);
    expect(ungroundedNumbers('12.6 hours', allowed)).toEqual(['12.6']);
  });

  it('reads thousands grouped by a comma, a point or a no-break space', () => {
    expect(ungroundedNumbers('1,250 reports', allowed)).toEqual([]);
    expect(ungroundedNumbers('1.250 signalements', allowed)).toEqual([]);
    expect(ungroundedNumbers('1\u202f250 signalements', allowed)).toEqual([]);
    expect(ungroundedNumbers('1,251 reports', allowed)).toEqual(['1,251']);
  });

  it('does not join numbers that an ordinary space separates', () => {
    // "7 250" is two numbers, 7 and 250, and 250 was not supplied.
    expect(ungroundedNumbers('in 7 250 cases', allowed)).toEqual(['250']);
  });

  it('checks each part of a date written with points', () => {
    expect(ungroundedNumbers('week of 14.12.2026', allowed)).toEqual([]);
    expect(ungroundedNumbers('week of 15.12.2026', allowed)).toEqual(['15.12.2026']);
  });

  it('does not take the full stop of a sentence for a decimal point', () => {
    expect(ungroundedNumbers('Reports: 42. Resolved: 30.', allowed)).toEqual([]);
  });

  it('skips the strings it is told to ignore, such as reference codes', () => {
    // Without the list, the digits of the code are read as figures (7 happens to be one).
    expect(ungroundedNumbers('See 7K3Q-9XPA: open 14 days', allowed)).toEqual(['3', '9']);
    expect(ungroundedNumbers('See 7K3Q-9XPA: open 14 days', allowed, ['7K3Q-9XPA'])).toEqual([]);
  });

  it('finds nothing in a text without numbers', () => {
    expect(ungroundedNumbers('No reports this period', [])).toEqual([]);
  });

  it('cannot see a number written as a word', () => {
    // A known limit, kept visible: the prompt asks for digits.
    expect(ungroundedNumbers('forty-three reports', allowed)).toEqual([]);
  });
});

describe('numbersIn', () => {
  it('lists the numbers of a name, in every script', () => {
    expect(numbersIn('Route 51, Sector ٣')).toEqual([51, 3]);
  });

  it('gives both readings of an ambiguous number', () => {
    expect(numbersIn('1,250')).toEqual([1250, 1.25]);
  });
});
