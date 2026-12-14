import { describe, expect, it } from 'vitest';
import { setupEmail, setupLinkUrl } from './setup-email.js';

const link = {
  setupToken: 'tok_01jf3k8q2m7x9v4t6r1p0s5n8b.secret+/=',
  purpose: 'invite' as const,
  expiresAt: '2026-12-21T09:30:00.000Z',
};

describe('setup email', () => {
  it('puts the encoded token where the URL template says', () => {
    expect(setupLinkUrl('https://dash.example/setup?token={token}', 'a+b/c')).toBe(
      'https://dash.example/setup?token=a%2Bb%2Fc',
    );
  });

  it('writes the invite in Arabic, English and French with the link and expiry', () => {
    const email = setupEmail(
      { email: 'rana@example.com', displayName: 'Rana' },
      link,
      'https://dash.example/setup?token={token}',
    );
    expect(email.to).toBe('rana@example.com');
    expect(email.subject).toContain('invitation');
    expect(email.text).toContain('مرحباً Rana');
    expect(email.text).toContain('Hello Rana');
    expect(email.text).toContain('Bonjour Rana');
    expect(email.text).toContain(
      setupLinkUrl('https://dash.example/setup?token={token}', link.setupToken),
    );
    expect(email.text).toContain('2026-12-21 09:30 UTC');
  });

  it('uses the reset wording for a reset link', () => {
    const email = setupEmail(
      { email: 'a@b.c', displayName: 'A' },
      { ...link, purpose: 'reset' },
      '{token}',
    );
    expect(email.subject).toContain('Reset your password');
  });
});
