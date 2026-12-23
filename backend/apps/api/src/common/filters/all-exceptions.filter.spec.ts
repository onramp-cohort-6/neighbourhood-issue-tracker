import { describe, expect, it } from 'vitest';
import { redactQueryParams, redactUrl } from './all-exceptions.filter.js';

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

describe('redactQueryParams', () => {
  it('cuts the parameter values of a failed query, keeping the SQL', () => {
    const message =
      'Failed query: select * from account where email = $1\nparams: maria@example.org,scrypt$16384\n    at run (db.js:1:1)';
    const redacted = redactQueryParams(message);
    expect(redacted).toContain('select * from account where email = $1');
    expect(redacted).toContain('params: [REDACTED]');
    expect(redacted).not.toContain('maria@example.org');
    expect(redacted).toContain('at run (db.js:1:1)');
  });
});
