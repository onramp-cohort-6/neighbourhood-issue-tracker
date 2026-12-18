import { createHash, timingSafeEqual } from 'node:crypto';
import { AI_CONTRACT_VERSION } from '@nit/shared';
import type { FastifyRequest } from 'fastify';
import { AppError } from './errors.js';

/** Contract versions this service answers: the one the schemas it validates with are at. */
export const SUPPORTED_CONTRACT_VERSIONS: readonly string[] = [AI_CONTRACT_VERSION];

const BEARER = 'Bearer ';

function digest(value: string): Buffer {
  return createHash('sha256').update(value).digest();
}

/**
 * Constant-time comparison. Both sides are hashed to the same length first, so
 * neither the token's length nor the position of the first wrong character shows in
 * how long the answer takes.
 */
export function tokenMatches(presented: string, expected: string): boolean {
  return timingSafeEqual(digest(presented), digest(expected));
}

/** Only the backend worker may call the contract endpoints. */
export function requireToken(expected: string) {
  return async (request: FastifyRequest): Promise<void> => {
    const header = request.headers.authorization ?? '';
    const presented = header.startsWith(BEARER) ? header.slice(BEARER.length) : '';
    if (!tokenMatches(presented, expected)) {
      throw new AppError('UNAUTHENTICATED', 'Missing or wrong bearer token');
    }
  };
}

/** A caller built against another contract version is refused, never half-understood. */
export async function requireContractVersion(request: FastifyRequest): Promise<void> {
  const received = request.headers['x-contract-version'];
  if (typeof received === 'string' && SUPPORTED_CONTRACT_VERSIONS.includes(received)) return;
  throw new AppError(
    'UNSUPPORTED_CONTRACT_VERSION',
    `Send X-Contract-Version: ${SUPPORTED_CONTRACT_VERSIONS.join(' or ')}`,
    {
      supported: [...SUPPORTED_CONTRACT_VERSIONS],
      received: typeof received === 'string' ? received.slice(0, 32) : null,
    },
  );
}
