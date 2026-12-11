import { idPattern, REF_CODE_PATTERN } from '@nit/shared';
import { describe, expect, it } from 'vitest';
import { idTime, newId, newRefCode } from './ids.js';

describe('IDs', () => {
  it('have the type prefix and match the shared pattern', () => {
    const id = newId('issue');
    expect(id).toMatch(idPattern('issue'));
    expect(id).toMatch(/^iss_/);
  });

  it('sort by creation time, so "newest first" is order by id', () => {
    const older = newId('report', Date.UTC(2026, 0, 1));
    const newer = newId('report', Date.UTC(2026, 0, 2));
    expect([newer, older].sort()).toEqual([older, newer]);
  });

  it('carry their creation time', () => {
    const at = Date.UTC(2026, 11, 12, 10, 30);
    expect(idTime(newId('issue', at)).getTime()).toBe(at);
  });

  it('do not repeat', () => {
    const ids = new Set(Array.from({ length: 10_000 }, () => newId('media')));
    expect(ids.size).toBe(10_000);
  });

  it('reference codes are readable and unambiguous', () => {
    for (let i = 0; i < 1000; i++) {
      const code = newRefCode();
      expect(code).toMatch(REF_CODE_PATTERN);
      expect(code).not.toMatch(/[ILOU]/);
    }
  });
});
