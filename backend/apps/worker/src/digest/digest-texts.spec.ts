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
      '0 new issues were reported and 0 were resolved. 1 are still open, 1 of them urgent. The oldest, 7K3Q-9XPA, has been open for 20 days.',
    );
    expect(summary.ar).toContain('أقدمها 7K3Q-9XPA');
    expect(summary.fr).toContain('Encore ouverts : 1, dont 1 urgents.');
    // Nothing open: no sentence about the oldest issue.
    expect(templateSummary(digestFigures([], period)).en).toBe(
      '0 new issues were reported and 0 were resolved. 0 are still open, 0 of them urgent.',
    );
  });

  it('emails the summary in Arabic, English and French, one after the other', () => {
    const figures = digestFigures([open], period);
    // The AI wrote English only: the other two languages keep the backend's own words.
    const summary = { ...templateSummary(figures), en: 'A quiet week.' };
    const mail = digestEmail('manager@example.org', figures, summary);
    expect(mail.to).toBe('manager@example.org');
    expect(mail.subject).toContain('Weekly summary');
    const [arabic, english, french] = mail.text.split('\n\n———\n\n');
    expect(arabic).toContain(summary.ar);
    expect(english).toBe('The week from 2026-12-21 to 2026-12-27\nA quiet week.');
    expect(french).toContain(summary.fr);
  });
});
