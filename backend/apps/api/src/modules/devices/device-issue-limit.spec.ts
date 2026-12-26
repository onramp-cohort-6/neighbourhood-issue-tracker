import { describe, expect, it } from 'vitest';
import { networkOf } from './device-issue-limit.service.js';

describe('networkOf', () => {
  it('keeps an IPv4 address, also when written as IPv6', () => {
    expect(networkOf('203.0.113.7')).toBe('203.0.113.7');
    expect(networkOf('::ffff:203.0.113.7')).toBe('203.0.113.7');
  });

  it('treats a whole IPv6 /64 as one, however it is written', () => {
    const network = '2001:db8:0:12';
    expect(networkOf('2001:db8:0:12:aaaa:bbbb:cccc:dddd')).toBe(network);
    expect(networkOf('2001:0DB8:0000:0012::1')).toBe(network);
    expect(networkOf('2001:db8:0:13::1')).not.toBe(network);
    expect(networkOf('2001:db8::1')).toBe('2001:db8:0:0');
  });
});
