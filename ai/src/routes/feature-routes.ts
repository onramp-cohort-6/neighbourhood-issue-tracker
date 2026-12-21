import type { FastifyPluginAsync } from 'fastify';
import {
  summarizeDigestRequestSchema,
  summarizeDigestResponseSchema,
} from '../contract/summarize-digest.js';
import type { DigestWriter } from '../ports/digest-writer.js';
import { contractRoute } from './contract-routes.js';

/**
 * ENDPOINTS BEYOND CONTRACT v1
 *
 * Each is proposed for the contract and not yet agreed with the backend, so each
 * exists only when its own switch is on (FEATURE_... in the environment) and
 * answers 404 otherwise. They take the same token and the same contract-version
 * header as the v1 endpoints, and are checked in the same way: the request against
 * its schema, then the answer against its schema before it is sent.
 */
export const FEATURE_ENDPOINTS = {
  summarizeDigest: '/summarize-digest',
} as const;

/** What is switched on. A feature that is missing here has no route. */
export interface Features {
  digest?: DigestWriter;
}

export function featureRoutes(features: Features): FastifyPluginAsync {
  return async (scope) => {
    const { digest } = features;
    if (digest) {
      contractRoute(
        scope,
        FEATURE_ENDPOINTS.summarizeDigest,
        summarizeDigestRequestSchema,
        summarizeDigestResponseSchema,
        (request) => digest.summarizeDigest(request),
      );
    }
  };
}
