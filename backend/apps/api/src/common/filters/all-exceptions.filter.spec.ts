import { describe, expect, it } from 'vitest';
import { redactUrl } from './all-exceptions.filter.js';

describe('redactUrl', () => {
  it('hides the signature of a signed photo link and keeps the rest', () => {
    expect(redactUrl('/v1/media/reports/2026/12/med_x.jpg?exp=1700000000&sig=abc123')).toBe(
      '/v1/media/reports/2026/12/med_x.jpg?exp=1700000000&sig=REDACTED',
    );
  });

  it('leaves URLs without secrets unchanged', () => {
    expect(redactUrl('/v1/issues?status=open')).toBe('/v1/issues?status=open');
    expect(redactUrl('/v1/health')).toBe('/v1/health');
  });
});
