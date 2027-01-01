import { DrizzleQueryError } from '@nit/db';
import { describe, expect, it } from 'vitest';
import { describeError, redactQueryParams, redactUrl } from './all-exceptions.filter.js';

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

describe('describeError', () => {
  it('keeps the SQL and what the database said of a failed query, and no value on any line', () => {
    const error = new DrizzleQueryError(
      'insert into "report" ("description") values ($1)',
      ['the first line\nand the second line of what a resident wrote'],
      Object.assign(new Error('violates check constraint "report_photo_count"'), {
        code: '23514',
        detail: 'Failing row contains (the second line of what a resident wrote).',
      }),
    );

    const text = describeError(error);

    expect(text).toContain('insert into "report" ("description") values ($1)');
    expect(text).toContain('violates check constraint "report_photo_count"');
    expect(text).not.toContain('the first line');
    expect(text).not.toContain('second line');
  });

  it('keeps the stack and the causes of any other error', () => {
    const error = new Error('could not save', { cause: new Error('disk full') });
    const text = describeError(error);
    expect(text).toContain('Error: could not save');
    expect(text).toContain('Caused by: disk full');
  });
});
