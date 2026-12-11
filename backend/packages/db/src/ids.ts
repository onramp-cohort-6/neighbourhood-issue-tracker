import { CROCKFORD_ALPHABET, ID_BODY_LENGTH, ID_PREFIXES, type IdKind } from '@nit/shared';
import { randomBytes } from 'node:crypto';

const TIME_CHARS = 10;
const RANDOM_CHARS = ID_BODY_LENGTH - TIME_CHARS;

function encodeBase32(value: bigint, length: number, alphabet: string): string {
  let out = '';
  for (let i = 0; i < length; i++) {
    out = alphabet[Number(value & 31n)] + out;
    value >>= 5n;
  }
  return out;
}

/**
 * A new ID such as `iss_01jf3k8q2m7x9v4t6r1p0s5n8b`: type prefix, 10 characters of
 * creation time, 16 random (80 bits). Sorts by creation time, so "newest first" is
 * `order by id desc` on the primary key.
 */
export function newId(kind: IdKind, now: number = Date.now()): string {
  const time = encodeBase32(BigInt(now), TIME_CHARS, CROCKFORD_ALPHABET);
  const random = encodeBase32(
    BigInt(`0x${randomBytes(10).toString('hex')}`),
    RANDOM_CHARS,
    CROCKFORD_ALPHABET,
  );
  return `${ID_PREFIXES[kind]}_${time}${random}`;
}

/** The creation time inside an ID. */
export function idTime(id: string): Date {
  const body = id.slice(id.indexOf('_') + 1, id.indexOf('_') + 1 + TIME_CHARS);
  let value = 0;
  for (const char of body) value = value * 32 + CROCKFORD_ALPHABET.indexOf(char);
  return new Date(value);
}

/**
 * A short code for residents, e.g. `7K3Q-9XPA` (40 random bits). Unique in the
 * database; on the rare collision the insert retries with a new one.
 */
export function newRefCode(): string {
  const code = encodeBase32(
    BigInt(`0x${randomBytes(5).toString('hex')}`),
    8,
    CROCKFORD_ALPHABET.toUpperCase(),
  );
  return `${code.slice(0, 4)}-${code.slice(4)}`;
}
