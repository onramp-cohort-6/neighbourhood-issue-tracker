import { textToHtml } from '@nit/mail';
import { CORE_LOCALES, NOTIFIED_STATUSES, type CoreLocale } from '@nit/shared';
import { describe, expect, it } from 'vitest';
import { statusEmail, stillThereEmail } from './follower-emails.js';

const issue = {
  issueId: 'iss_01jf3k8q2m7x9v4t6r1p0s5n8b',
  refCode: '7K3Q-9XPA',
  title: { en: 'Pothole near\n the bakery', ar: 'حفرة قرب المخبز' },
};
const links = {
  issueUrl: 'https://app.example.org/resident?issue={issueId}',
  unsubscribeUrl: 'https://app.example.org/unsubscribe?token={token}',
};
const to = (locale: CoreLocale) => ({ email: 'layla@example.org', locale, token: 'tok 123' });

describe('status emails to followers', () => {
  it('names the issue by code and title, says the new status and links to both pages', () => {
    const mail = statusEmail(to('en'), issue, 'in_progress', links);
    expect(mail.to).toBe('layla@example.org');
    expect(mail.subject).toBe('News about report 7K3Q-9XPA');
    // The title stays on one line, whatever it holds.
    expect(mail.text).toContain('7K3Q-9XPA: Pothole near the bakery\nWork on it has started.');
    expect(mail.text).toContain(`https://app.example.org/resident?issue=${issue.issueId}`);
    expect(mail.text).toContain('https://app.example.org/unsubscribe?token=tok%20123');
  });

  it('has its own words for every status in every language', () => {
    const texts = CORE_LOCALES.flatMap((locale) =>
      NOTIFIED_STATUSES.map((status) => statusEmail(to(locale), issue, status, links).text),
    );
    expect(new Set(texts).size).toBe(CORE_LOCALES.length * NOTIFIED_STATUSES.length);
    for (const text of texts) expect(text).toContain('/unsubscribe?token=tok%20123');
  });

  it('writes Arabic with the Arabic title, in HTML that reads right to left', () => {
    const mail = statusEmail(to('ar'), issue, 'resolved', links);
    expect(mail.text).toContain('البلاغ 7K3Q-9XPA: حفرة قرب المخبز');
    expect(textToHtml(mail.text)).toContain('<p dir="auto">مرحباً،</p>');
    // No French title: another language rather than none.
    const french = statusEmail(to('fr'), issue, 'acknowledged', links);
    expect(french.text).toContain('Signalement 7K3Q-9XPA : حفرة قرب المخبز');
  });

  it('asks whether an old issue is still there, with the same two links', () => {
    const mail = stillThereEmail(to('en'), issue, links);
    expect(mail.subject).toBe('Is report 7K3Q-9XPA still there?');
    expect(mail.text.split('\n\n')).toEqual([
      'Hello,',
      'A report you follow has been open for a while. Is the problem still there?',
      'Report 7K3Q-9XPA: Pothole near the bakery',
      `Open the report and answer yes or no:\nhttps://app.example.org/resident?issue=${issue.issueId}`,
      '———',
      expect.stringContaining('https://app.example.org/unsubscribe?token=tok%20123'),
    ]);
    const subjects = CORE_LOCALES.map(
      (locale) => stillThereEmail(to(locale), issue, links).subject,
    );
    expect(new Set(subjects).size).toBe(3);
  });

  it('links to the issue page only while the issue has one', () => {
    expect(statusEmail(to('en'), issue, 'duplicate', links).text).not.toContain('?issue=');
  });
});
