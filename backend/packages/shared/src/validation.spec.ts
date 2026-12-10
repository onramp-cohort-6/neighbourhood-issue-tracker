import { describe, expect, it } from 'vitest';
import { z } from 'zod';
import { toValidationIssues } from './validation.js';

const schema = z.object({
  title: z.string().min(3).max(10),
  severity: z.coerce.number().int().min(1).max(5),
  email: z.email().optional(),
  kind: z.enum(['pothole', 'light']),
  location: z.object({ lat: z.number() }),
});

function issuesFor(input: unknown) {
  const result = schema.safeParse(input);
  if (result.success) throw new Error('expected the input to be invalid');
  return toValidationIssues(result.error, input);
}

const valid = { title: 'Pothole', severity: 3, kind: 'pothole', location: { lat: 33.9 } };

describe('toValidationIssues', () => {
  it('reports a missing field as REQUIRED, including nested and coerced ones', () => {
    const issues = issuesFor({ kind: 'pothole', location: {} });

    expect(issues.map(({ path, code }) => ({ path, code }))).toEqual([
      { path: 'title', code: 'REQUIRED' },
      { path: 'severity', code: 'REQUIRED' },
      { path: 'location.lat', code: 'REQUIRED' },
    ]);
  });

  it('reports the wrong type with what was expected', () => {
    expect(issuesFor({ ...valid, severity: 'high' })).toMatchObject([
      { path: 'severity', code: 'INVALID_TYPE', params: { expected: 'number' } },
    ]);
  });

  it('reports limits with the numbers the frontend needs for its message', () => {
    expect(issuesFor({ ...valid, title: 'ab', severity: 9 })).toMatchObject([
      { path: 'title', code: 'TOO_SMALL', params: { minimum: 3, kind: 'string' } },
      { path: 'severity', code: 'TOO_BIG', params: { maximum: 5, kind: 'number' } },
    ]);
  });

  it('reports a bad format and a value outside the allowed list', () => {
    expect(issuesFor({ ...valid, email: 'nope', kind: 'tree' })).toMatchObject([
      { path: 'email', code: 'INVALID_FORMAT', params: { format: 'email' } },
      { path: 'kind', code: 'INVALID_VALUE', params: { allowed: ['pothole', 'light'] } },
    ]);
  });
});
