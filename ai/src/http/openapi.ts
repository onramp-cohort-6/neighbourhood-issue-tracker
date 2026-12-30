import {
  AI_CONTRACT_VERSION,
  AI_ENDPOINTS,
  analyzeReportRequestSchema,
  analyzeReportResponseSchema,
  matchFieldRoleRequestSchema,
  matchFieldRoleResponseSchema,
  translateRequestSchema,
  translateResponseSchema,
} from '@nit/shared';
import { z } from 'zod';
import { analysisExtrasSchema } from '../contract/analysis-extras.js';
import {
  matchDuplicateRequestSchema,
  matchDuplicateResponseSchema,
} from '../contract/match-duplicate.js';
import {
  suggestCategoryRequestSchema,
  suggestCategoryResponseSchema,
} from '../contract/suggest-category.js';
import {
  summarizeDigestRequestSchema,
  summarizeDigestResponseSchema,
} from '../contract/summarize-digest.js';
import {
  verifyResolutionRequestSchema,
  verifyResolutionResponseSchema,
} from '../contract/verify-resolution.js';
import { FEATURE_ENDPOINTS } from '../routes/feature-routes.js';
import { ERROR_STATUS, type ErrorCode } from './errors.js';

/**
 * THE SERVICE DESCRIBED AS OPENAPI 3.1
 *
 * Built from the same zod schemas the routes check requests and answers with, so
 * the description cannot say something the service does not do. `pnpm openapi`
 * writes it to ai/openapi.json, and a test fails when that file is out of date.
 *
 * What a schema cannot say is written in the descriptions: which endpoints exist
 * only behind a switch, and that an answer may carry optional fields.
 */

type JsonSchema = Record<string, unknown>;

interface Operation {
  path: string;
  name: string;
  summary: string;
  description: string;
  request: unknown;
  response: unknown;
  /** Optional fields the answer may also carry. */
  extras?: unknown;
  /** The environment switch the endpoint exists behind; none for contract v1. */
  flag?: string;
  errors: readonly ErrorCode[];
}

/** What any guarded endpoint can answer, whatever it does. */
const ALWAYS: readonly ErrorCode[] = [
  'VALIDATION_FAILED',
  'UNSUPPORTED_CONTRACT_VERSION',
  'UNAUTHENTICATED',
  'INTERNAL',
];
/** What an endpoint that asks a model can answer on top. */
const MODEL: readonly ErrorCode[] = [
  'BUDGET_REACHED',
  'BAD_MODEL_OUTPUT',
  'PROVIDER_UNAVAILABLE',
  'BUSY',
  'PROVIDER_TIMEOUT',
];

const OPERATIONS: readonly Operation[] = [
  {
    path: AI_ENDPOINTS.analyzeReport,
    name: 'AnalyzeReport',
    summary: 'Say what a report shows',
    description:
      'Whether the report is a civic issue, its category and severity, a title in three languages, and a confidence. Contract v1. The answer may also carry the optional fields of AnalyzeReportExtras; a caller that does not know them drops them.',
    request: analyzeReportRequestSchema,
    response: analyzeReportResponseSchema,
    extras: analysisExtrasSchema,
    errors: [...ALWAYS, 'PHOTO_UNUSABLE', 'PHOTO_UNREACHABLE', ...MODEL],
  },
  {
    path: AI_ENDPOINTS.matchFieldRole,
    name: 'MatchFieldRole',
    summary: 'Choose the team that handles an issue',
    description:
      'One of the teams sent in the request, or null. Contract v1. An ID that was not sent is never answered.',
    request: matchFieldRoleRequestSchema,
    response: matchFieldRoleResponseSchema,
    errors: [...ALWAYS, ...MODEL],
  },
  {
    path: AI_ENDPOINTS.translate,
    name: 'Translate',
    summary: 'Translate a text into the languages asked for',
    description:
      'Contract v1. A language that cannot be translated is left out; the source text is never returned as a translation.',
    request: translateRequestSchema,
    response: translateResponseSchema,
    errors: [...ALWAYS, ...MODEL],
  },
  {
    path: FEATURE_ENDPOINTS.summarizeDigest,
    name: 'SummarizeDigest',
    summary: "Write a municipality's digest for a period",
    description:
      'Words around figures the caller computed. Every number in the text is one that was sent; a digest with any other number is refused (502).',
    request: summarizeDigestRequestSchema,
    response: summarizeDigestResponseSchema,
    flag: 'FEATURE_SUMMARIZE_DIGEST',
    errors: [...ALWAYS, ...MODEL],
  },
  {
    path: FEATURE_ENDPOINTS.matchDuplicate,
    name: 'MatchDuplicate',
    summary: 'Say whether a new report is an issue that is already open',
    description:
      'Rules first (distance, category, similarity), then a comparison of photos. "same" is only answered after the photos of both were compared. Photos that cannot be used give "unsure", not an error.',
    request: matchDuplicateRequestSchema,
    response: matchDuplicateResponseSchema,
    flag: 'FEATURE_MATCH_DUPLICATE',
    errors: [...ALWAYS, ...MODEL],
  },
  {
    path: FEATURE_ENDPOINTS.verifyResolution,
    name: 'VerifyResolution',
    summary: 'Give an opinion on the photos of a fix',
    description:
      'Advisory only: the answer names no issue and changes nothing. Photos that cannot be used give "cannot_tell", not an error.',
    request: verifyResolutionRequestSchema,
    response: verifyResolutionResponseSchema,
    flag: 'FEATURE_VERIFY_RESOLUTION',
    errors: [...ALWAYS, ...MODEL],
  },
  {
    path: FEATURE_ENDPOINTS.suggestCategory,
    name: 'SuggestCategory',
    summary: 'Suggest a category from what a resident typed',
    description:
      'From the text alone, for a form to preselect. A suggestion only: the category of an issue still comes from /analyze-report.',
    request: suggestCategoryRequestSchema,
    response: suggestCategoryResponseSchema,
    flag: 'FEATURE_SUGGEST_CATEGORY',
    errors: [...ALWAYS, ...MODEL],
  },
];

const ERROR_MEANING: Record<ErrorCode, string> = {
  VALIDATION_FAILED: 'The request does not follow the schema',
  UNSUPPORTED_CONTRACT_VERSION: 'X-Contract-Version is missing or not supported',
  UNAUTHENTICATED: 'The bearer token is missing or wrong',
  NOT_FOUND: 'No such route: also the answer of an endpoint whose switch is off',
  PHOTO_UNUSABLE: 'No photo of the report is a picture the service accepts',
  PHOTO_UNREACHABLE: 'No photo could be fetched just now: the same request may work in a moment',
  INTERNAL: 'An unexpected failure',
  BAD_MODEL_OUTPUT: "The model's answer is outside the contract and was not sent",
  BUDGET_REACHED: "Today's spending limit on models is reached",
  PROVIDER_UNAVAILABLE: 'The model provider cannot be reached',
  BUSY: 'More requests at once than the service takes',
  PROVIDER_TIMEOUT: 'No answer inside the time one request gets',
};

/** A zod schema as JSON Schema, as a caller reads (`input`) or receives (`output`) it. */
function jsonSchema(schema: unknown, io: 'input' | 'output'): JsonSchema {
  // The contract package brings its own copy of zod; the two are the same version.
  const { $schema: _dialect, ...rest } = z.toJSONSchema(schema as z.ZodType, {
    io,
    unrepresentable: 'any',
  }) as JsonSchema;
  if (io === 'output') {
    // The routes drop unknown fields instead of refusing them, and the worker does the same.
    delete rest.additionalProperties;
  }
  return rest;
}

const reference = (name: string) => ({ $ref: `#/components/schemas/${name}` });

function errorResponses(codes: readonly ErrorCode[], flag?: string) {
  const all: ErrorCode[] = flag ? [...codes, 'NOT_FOUND'] : [...codes];
  const byStatus = new Map<number, ErrorCode[]>();
  for (const code of all) {
    byStatus.set(ERROR_STATUS[code], [...(byStatus.get(ERROR_STATUS[code]) ?? []), code]);
  }
  return Object.fromEntries(
    [...byStatus.entries()]
      .sort(([a], [b]) => a - b)
      .map(([status, list]) => [
        String(status),
        {
          description: list.map((code) => `${code}: ${ERROR_MEANING[code]}`).join('. '),
          content: { 'application/json': { schema: reference('Error') } },
        },
      ]),
  );
}

export function buildOpenApi(version: string) {
  const schemas: Record<string, JsonSchema> = {
    Error: {
      type: 'object',
      description:
        'The same error format as the backend. The worker reads only the status; the body is for whoever debugs a failed call.',
      properties: {
        error: {
          type: 'object',
          properties: {
            code: { type: 'string', enum: Object.keys(ERROR_STATUS) },
            message: { type: 'string' },
            details: { type: 'object' },
            requestId: { type: 'string' },
          },
          required: ['code', 'message', 'details', 'requestId'],
        },
      },
      required: ['error'],
    },
  };
  const paths: Record<string, unknown> = {
    '/health': {
      get: {
        operationId: 'health',
        summary: 'Is the service up?',
        description:
          'Open, for container health checks. A caller that does send an Authorization header has its token checked, so the backend can find out at start that its token is wrong. Says nothing about the model provider.',
        security: [],
        responses: {
          ...errorResponses(['UNAUTHENTICATED']),
          '200': {
            description: 'The service is up',
            content: {
              'application/json': {
                schema: {
                  type: 'object',
                  properties: { status: { type: 'string', enum: ['ok'] } },
                  required: ['status'],
                },
              },
            },
          },
        },
      },
    },
  };

  for (const operation of OPERATIONS) {
    schemas[`${operation.name}Request`] = jsonSchema(operation.request, 'input');
    schemas[`${operation.name}Response`] = jsonSchema(operation.response, 'output');
    if (operation.extras) {
      schemas[`${operation.name}Extras`] = jsonSchema(operation.extras, 'output');
    }
    const answer = operation.extras
      ? {
          allOf: [reference(`${operation.name}Response`), reference(`${operation.name}Extras`)],
        }
      : reference(`${operation.name}Response`);
    paths[operation.path] = {
      post: {
        operationId: operation.name.charAt(0).toLowerCase() + operation.name.slice(1),
        summary: operation.summary,
        description: operation.flag
          ? `${operation.description}\n\nOptional in the contract. The endpoint exists only when ${operation.flag}=true; otherwise it answers 404, and the backend does without it.`
          : operation.description,
        tags: [operation.flag ? 'Beyond contract v1' : 'Contract v1'],
        parameters: [{ $ref: '#/components/parameters/ContractVersion' }],
        requestBody: {
          required: true,
          content: {
            'application/json': { schema: reference(`${operation.name}Request`) },
          },
        },
        responses: {
          '200': {
            description: 'The answer, checked against its schema before it was sent',
            content: { 'application/json': { schema: answer } },
          },
          ...errorResponses(operation.errors, operation.flag),
        },
      },
    };
  }

  return {
    openapi: '3.1.0',
    info: {
      title: 'Neighbourhood Issue Tracker: AI service',
      version,
      description:
        'Answers the backend worker\'s questions about reports. The worker is the only client. It treats any status other than 2xx, a timeout after 20 s, or a body that fails its schema as "the AI could not do it" and falls back, so an error here never loses a report.',
    },
    tags: [
      { name: 'Contract v1', description: 'Agreed with the backend and called by its worker.' },
      {
        name: 'Beyond contract v1',
        description:
          'Optional endpoints of the contract, added after v1. Each exists only behind its own environment switch, off by default.',
      },
    ],
    security: [{ workerToken: [] }],
    paths,
    components: {
      securitySchemes: {
        workerToken: {
          type: 'http',
          scheme: 'bearer',
          description: 'The secret shared with the backend worker (CIVIC_AI_TOKEN).',
        },
      },
      parameters: {
        ContractVersion: {
          name: 'X-Contract-Version',
          in: 'header',
          required: true,
          schema: { type: 'string', enum: [AI_CONTRACT_VERSION] },
        },
      },
      schemas,
    },
  };
}
