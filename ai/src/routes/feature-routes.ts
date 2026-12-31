import {
  AI_OPTIONAL_ENDPOINTS,
  matchDuplicateRequestSchema,
  matchDuplicateResponseSchema,
  suggestCategoryRequestSchema,
  suggestCategoryResponseSchema,
  summarizeDigestRequestSchema,
  summarizeDigestResponseSchema,
  verifyResolutionRequestSchema,
  verifyResolutionResponseSchema,
} from '@nit/shared';
import type { FastifyPluginAsync } from 'fastify';
import type { CategorySuggester } from '../ports/category-suggester.js';
import type { DigestWriter } from '../ports/digest-writer.js';
import type { DuplicateMatcher } from '../ports/duplicate-matcher.js';
import type { ResolutionVerifier } from '../ports/resolution-verifier.js';
import { contractRoute } from './contract-routes.js';

/**
 * THE OPTIONAL ENDPOINTS OF THE CONTRACT
 *
 * Each exists only when its own switch is on (FEATURE_... in the environment) and
 * answers 404 otherwise, which the backend does without. They take the same token and
 * the same contract-version header as the v1 endpoints, and are checked in the same
 * way, with the schemas of `@nit/shared` that the worker itself checks with: the request
 * against its schema, then the answer against its schema before it is sent.
 */
export const FEATURE_ENDPOINTS = AI_OPTIONAL_ENDPOINTS;

/** A headline is one line, a highlight a few sentences. */
export const DIGEST_HEADLINE_MAX = 200;
export const DIGEST_HIGHLIGHT_MAX = 500;

const within = (text: Record<string, string | undefined>, max: number) =>
  Object.values(text).every((value) => value === undefined || value.length <= max);

/**
 * The contract's digest, refined: this service is stricter about the digest it sends
 * than the backend is about the one it accepts (2 000 characters a text). A model that
 * writes a paragraph as a headline has not done the work.
 */
const sentDigestSchema = summarizeDigestResponseSchema
  .refine((digest) => within(digest.headline, DIGEST_HEADLINE_MAX), {
    path: ['headline'],
    message: 'a headline is one line',
  })
  .refine((digest) => digest.highlights.every((item) => within(item.text, DIGEST_HIGHLIGHT_MAX)), {
    path: ['highlights'],
    message: 'a highlight is a few sentences',
  });

/** What is switched on. A feature that is missing here has no route. */
export interface Features {
  digest?: DigestWriter;
  duplicates?: DuplicateMatcher;
  resolutions?: ResolutionVerifier;
  suggestions?: CategorySuggester;
}

export function featureRoutes(features: Features): FastifyPluginAsync {
  return async (scope) => {
    const { digest, duplicates, resolutions, suggestions } = features;
    if (digest) {
      contractRoute(
        scope,
        FEATURE_ENDPOINTS.summarizeDigest,
        summarizeDigestRequestSchema,
        sentDigestSchema,
        (request) => digest.summarizeDigest(request),
      );
    }
    if (duplicates) {
      contractRoute(
        scope,
        FEATURE_ENDPOINTS.matchDuplicate,
        matchDuplicateRequestSchema,
        matchDuplicateResponseSchema,
        (request) => duplicates.matchDuplicate(request),
      );
    }
    if (resolutions) {
      contractRoute(
        scope,
        FEATURE_ENDPOINTS.verifyResolution,
        verifyResolutionRequestSchema,
        verifyResolutionResponseSchema,
        (request) => resolutions.verifyResolution(request),
      );
    }
    if (suggestions) {
      contractRoute(
        scope,
        FEATURE_ENDPOINTS.suggestCategory,
        suggestCategoryRequestSchema,
        suggestCategoryResponseSchema,
        (request) => suggestions.suggestCategory(request),
      );
    }
  };
}
