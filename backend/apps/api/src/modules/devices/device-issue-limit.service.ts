import { createHmac } from 'node:crypto';
import { Inject, Injectable } from '@nestjs/common';
import { AppError } from '../../common/errors/app-error.js';
import { ENV, type Env } from '../../config/env.js';
import { FixedWindowCounter } from '../../infra/redis/fixed-window-counter.js';

const WINDOW_SECONDS = 3600;
/** The machine itself: development and tests. Never counted per address. */
export const LOOPBACK = /^(::ffff:)?127\.|^::1$/;

/**
 * How many new device IDs one network address gets per hour. Without it, a script could
 * ask for a new ID after every ten reports. Only a keyed hash of the address is kept, in
 * Redis, for an hour: the address itself is never stored or logged.
 *
 * The limit is generous because mobile networks put many phones behind one address.
 * Requests from the machine itself are not counted (development, tests).
 */
@Injectable()
export class DeviceIssueLimitService {
  constructor(
    @Inject(ENV) private readonly env: Env,
    @Inject(FixedWindowCounter) private readonly counter: FixedWindowCounter,
  ) {}

  /** Counts one new device ID for this address. Throws `RATE_LIMITED` over the limit. */
  async consume(address: string | undefined): Promise<void> {
    const limit = this.env.DEVICES_PER_ADDRESS_PER_HOUR;
    if (limit === 0 || !address || LOOPBACK.test(address)) return;
    const key = this.key(address);
    if (await this.counter.consume(key, limit, WINDOW_SECONDS)) return;
    const { secondsLeft } = await this.counter.peek(key);
    throw new AppError('RATE_LIMITED', 'Too many new device IDs from this network address', {
      limit,
      retryAfterSeconds: Math.max(1, secondsLeft),
    });
  }

  private key(address: string): string {
    const hash = createHmac('sha256', this.env.DEVICE_ID_SECRET)
      .update(`address:${networkOf(address)}`)
      .digest('base64url');
    return `nit:device-issue:${hash}`;
  }
}

/**
 * What counts as one address. An IPv6 customer is given a whole /64 and can use a new
 * address in it for every request, so only the first four groups count.
 */
export function networkOf(address: string): string {
  const mapped = /^::ffff:(\d+\.\d+\.\d+\.\d+)$/i.exec(address);
  if (mapped) return mapped[1]!;
  if (!address.includes(':')) return address;
  const [head = '', tail] = address.toLowerCase().split('::');
  const groups = head === '' ? [] : head.split(':');
  if (tail !== undefined) {
    const last = tail === '' ? [] : tail.split(':');
    while (groups.length + last.length < 8) groups.push('0');
    groups.push(...last);
  }
  return groups
    .slice(0, 4)
    .map((group) => group.replace(/^0+(?=.)/, ''))
    .join(':');
}
