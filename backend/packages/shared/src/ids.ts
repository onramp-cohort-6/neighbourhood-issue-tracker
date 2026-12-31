import { z } from 'zod';

/**
 * IDS
 *
 * Every ID is a type prefix plus 26 lowercase Crockford base32 characters:
 * 10 for the creation time in milliseconds, 16 random. So IDs are unique without a
 * database round trip, sort by creation time (lists page by ID, no extra index),
 * and say what they point at when they show up in a log (`iss_…` is an issue).
 *
 * Generated on the server by `newId` in @nit/db.
 */
export const ID_PREFIXES = {
  account: 'acc',
  session: 'ses',
  report: 'rep',
  issue: 'iss',
  media: 'med',
  fieldRole: 'rol',
  accountToken: 'tok',
  follower: 'fol',
  area: 'are',
} as const;

export type IdKind = keyof typeof ID_PREFIXES;
export type IdPrefix = (typeof ID_PREFIXES)[IdKind];

export const ID_BODY_LENGTH = 26;
export const CROCKFORD_ALPHABET = '0123456789abcdefghjkmnpqrstvwxyz';

export function idPattern(kind: IdKind): RegExp {
  return new RegExp(`^${ID_PREFIXES[kind]}_[${CROCKFORD_ALPHABET}]{${ID_BODY_LENGTH}}$`);
}

/** Validates an ID of one kind, e.g. `idSchema('issue')` accepts only `iss_…`. */
export function idSchema(kind: IdKind) {
  return z
    .string()
    .regex(idPattern(kind))
    .meta({
      description: `${kind} ID (\`${ID_PREFIXES[kind]}_…\`)`,
      example: `${ID_PREFIXES[kind]}_01jf3k8q2m7x9v4t6r1p0s5n8b`,
    });
}

/**
 * Short code a resident can read out over the phone, e.g. `7K3Q-9XPA`. Crockford
 * base32 in upper case: no I, L, O or U, so it cannot be misread.
 */
export const REF_CODE_PATTERN = /^[0-9A-HJKMNP-TV-Z]{4}-[0-9A-HJKMNP-TV-Z]{4}$/;
