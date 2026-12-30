import { digestFigures } from '@nit/shared';
import { describe, expect, it } from 'vitest';
import { digestEmail, templateSummary } from './digest-texts.js';

const period = { from: '2026-12-21', to: '2026-12-27' };
const open = {
  refCode: '7K3Q-9XPA',
  category: 'pothole',
  severity: 'high',
  status: 'reported',
  title: { en: 'Pothole' },
  reportedAt: new Date('2026-12-07T10:00:00Z'),
  resolvedAt: null,
} as const;

describe('the words of the weekly digest', () => {
  it('writes the summary itself, in three languages, when the AI wrote none', () => {
    const summary = templateSummary(digestFigures([open], period));
    expect(summary.en).toBe(
      'New issues reported: 0. Resolved: 0. Still open: 1, of which urgent: 1. The oldest, 7K3Q-9XPA, has been open for 20 days.',
    );
    expect(summary.ar).toContain('أقدمها 7K3Q-9XPA');
    expect(summary.fr).toContain('Encore ouverts : 1, dont 1 urgents.');
    // Nothing open: no sentence about the oldest issue.
    expect(templateSummary(digestFigures([], period)).en).toBe(
      'New issues reported: 0. Resolved: 0. Still open: 0, of which urgent: 0.',
    );
  });

  it('emails the summary in Arabic, English and French, one after the other', () => {
    const figures = digestFigures([open], period);
    // The AI wrote English only: the other two languages keep the backend's own words.
    const summary = { ...templateSummary(figures), en: 'A quiet week.' };
    const mail = digestEmail('manager@example.org', {
      figures,
      headline: null,
      summary,
      highlights: [],
    });
    expect(mail.to).toBe('manager@example.org');
    expect(mail.subject).toContain('Weekly summary');
    const [arabic, english, french] = mail.text.split('\n\n———\n\n');
    expect(arabic).toContain(summary.ar);
    expect(english).toBe('The week from 2026-12-21 to 2026-12-27\nA quiet week.');
    expect(french).toContain(summary.fr);
  });

  it('puts the headline above the summary and the highlights under it, with their issues', () => {
    const figures = digestFigures([open], period);
    const mail = digestEmail('manager@example.org', {
      figures,
      headline: { en: 'One road needs a decision', fr: 'Une route attend une décision' },
      summary: { en: 'A quiet week.' },
      highlights: [
        { text: { en: 'The oldest pothole is still open.' }, refCodes: ['7K3Q-9XPA', '7K3Q-0001'] },
        { text: { en: 'Lighting reports doubled.' }, refCodes: [] },
      ],
    });
    const [, english, french] = mail.text.split('\n\n———\n\n');
    expect(english).toBe(
      [
        'The week from 2026-12-21 to 2026-12-27',
        'One road needs a decision',
        'A quiet week.',
        '- The oldest pothole is still open. (7K3Q-9XPA, 7K3Q-0001)',
        '- Lighting reports doubled.',
      ].join('\n'),
    );
    // A language the AI did not write falls back to one it did, as everywhere else.
    expect(french).toContain('Une route attend une décision');
    expect(french).toContain('A quiet week.');
  });

  it('says in its own summary where most new reports came from', () => {
    const souk = { id: 'are_souk', name: 'Old Souk' };
    const inWeek = { ...open, reportedAt: new Date('2026-12-22T10:00:00Z'), area: souk };
    const summary = templateSummary(
      digestFigures([inWeek, { ...inWeek, refCode: '7K3Q-0002' }], period),
    );
    expect(summary.en).toContain('Most new reports came from Old Souk: 2.');
    expect(summary.fr).toContain('Old Souk : 2.');
    expect(summary.ar).toContain('Old Souk: 2.');
    // No hotspot: no sentence.
    expect(templateSummary(digestFigures([inWeek], period)).en).not.toContain('Most new reports');
  });
});
