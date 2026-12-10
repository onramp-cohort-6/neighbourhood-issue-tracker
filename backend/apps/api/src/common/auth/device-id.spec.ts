import { DEVICE_ID_PATTERN } from '@nit/shared';
import { describe, expect, it } from 'vitest';
import { deviceKey, isValidDeviceId, issueDeviceId } from './device-id.js';

const SECRET = 'test-secret-test-secret-test-secret!';

describe('device IDs', () => {
  it('issues IDs in the published format, different every time', () => {
    const first = issueDeviceId(SECRET);
    const second = issueDeviceId(SECRET);

    expect(first).toMatch(DEVICE_ID_PATTERN);
    expect(first).not.toBe(second);
  });

  it('accepts an ID it issued', () => {
    expect(isValidDeviceId(issueDeviceId(SECRET), SECRET)).toBe(true);
  });

  it('rejects an ID with a changed random part or signature', () => {
    const id = issueDeviceId(SECRET);
    const flip = (char: string) => (char === 'A' ? 'B' : 'A');
    const changedRandom = `dev_${flip(id[4]!)}${id.slice(5)}`;
    const changedSignature = `${id.slice(0, -1)}${flip(id.at(-1)!)}`;

    expect(isValidDeviceId(changedRandom, SECRET)).toBe(false);
    expect(isValidDeviceId(changedSignature, SECRET)).toBe(false);
  });

  it('rejects an ID signed with another secret', () => {
    expect(isValidDeviceId(issueDeviceId('another-secret-another-secret-12'), SECRET)).toBe(false);
  });

  it('rejects anything that is not a device ID', () => {
    for (const value of [undefined, '', 'dev_', 'abc', 42, ['dev_x'], 'dev_' + 'a'.repeat(66)]) {
      expect(isValidDeviceId(value, SECRET)).toBe(false);
    }
  });

  it('keys counters by the random part', () => {
    const id = issueDeviceId(SECRET);
    expect(deviceKey(id)).toBe(id.slice(4, 26));
  });
});
