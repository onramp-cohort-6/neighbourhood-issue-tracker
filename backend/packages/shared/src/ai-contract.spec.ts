import { existsSync, readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { z } from 'zod';
import {
  AI_ENDPOINTS,
  AI_OPTIONAL_ENDPOINTS,
  analysisExtrasSchema,
  answerMetaSchema,
  analyzeReportRequestSchema,
  analyzeReportResponseSchema,
  matchDuplicateRequestSchema,
  matchDuplicateResponseSchema,
  matchFieldRoleRequestSchema,
  matchFieldRoleResponseSchema,
  suggestCategoryRequestSchema,
  suggestCategoryResponseSchema,
  summarizeDigestRequestSchema,
  summarizeDigestResponseSchema,
  translateRequestSchema,
  translateResponseSchema,
  verifyResolutionRequestSchema,
  verifyResolutionResponseSchema,
} from './ai-contract.js';

/**
 * The AI service publishes what it accepts and answers in `ai/openapi.json`, generated
 * from the schemas of this package, which it imports. These tests hold the contract
 * against that file, so a schema cannot change here without the published description
 * being written again.
 */
const OPENAPI_PATH = fileURLToPath(new URL('../../../../ai/openapi.json', import.meta.url));

type Json = Record<string, unknown>;

const CONTRACT: Record<string, { request: z.ZodType; response: z.ZodType }> = {
  [AI_ENDPOINTS.analyzeReport]: {
    request: analyzeReportRequestSchema,
    response: analyzeReportResponseSchema,
  },
  [AI_ENDPOINTS.matchFieldRole]: {
    request: matchFieldRoleRequestSchema,
    response: matchFieldRoleResponseSchema,
  },
  [AI_ENDPOINTS.translate]: { request: translateRequestSchema, response: translateResponseSchema },
  [AI_OPTIONAL_ENDPOINTS.matchDuplicate]: {
    request: matchDuplicateRequestSchema,
    response: matchDuplicateResponseSchema,
  },
  [AI_OPTIONAL_ENDPOINTS.verifyResolution]: {
    request: verifyResolutionRequestSchema,
    response: verifyResolutionResponseSchema,
  },
  [AI_OPTIONAL_ENDPOINTS.suggestCategory]: {
    request: suggestCategoryRequestSchema,
    response: suggestCategoryResponseSchema,
  },
  [AI_OPTIONAL_ENDPOINTS.summarizeDigest]: {
    request: summarizeDigestRequestSchema,
    response: summarizeDigestResponseSchema,
  },
};

/** Property names and required names of an OpenAPI schema, following `$ref` and `allOf`. */
function shape(document: Json, schema: Json): { properties: string[]; required: string[] } {
  if (typeof schema.$ref === 'string') {
    const name = schema.$ref.split('/').at(-1) as string;
    const schemas = (document.components as Json).schemas as Record<string, Json>;
    return shape(document, schemas[name] as Json);
  }
  if (Array.isArray(schema.allOf)) {
    const parts = (schema.allOf as Json[]).map((part) => shape(document, part));
    return {
      properties: parts.flatMap((part) => part.properties),
      required: parts.flatMap((part) => part.required),
    };
  }
  return {
    properties: Object.keys((schema.properties as Json | undefined) ?? {}),
    required: (schema.required as string[] | undefined) ?? [],
  };
}

function body(document: Json, operation: Json, where: 'request' | 'response'): Json {
  const holder =
    where === 'request'
      ? (operation.requestBody as Json)
      : ((operation.responses as Json)['200'] as Json);
  return ((holder.content as Json)['application/json'] as Json).schema as Json;
}

function ours(schema: z.ZodType, io: 'input' | 'output') {
  const json = z.toJSONSchema(schema, { io, unrepresentable: 'any' }) as Json;
  return {
    properties: Object.keys((json.properties as Json | undefined) ?? {}),
    required: (json.required as string[] | undefined) ?? [],
  };
}

/** Every list of codes in a JSON schema, by where it is: `candidates[].category`. */
function codes(document: Json, schema: Json, at = ''): Record<string, string[]> {
  if (typeof schema.$ref === 'string') {
    const name = schema.$ref.split('/').at(-1) as string;
    const schemas = (document.components as Json).schemas as Record<string, Json>;
    return codes(document, schemas[name] as Json, at);
  }
  const found: Record<string, string[]> = {};
  if (Array.isArray(schema.enum)) found[at] = [...(schema.enum as string[])].sort();
  for (const part of [...((schema.allOf ?? []) as Json[]), ...((schema.anyOf ?? []) as Json[])]) {
    Object.assign(found, codes(document, part, at));
  }
  for (const [name, property] of Object.entries(
    (schema.properties ?? {}) as Record<string, Json>,
  )) {
    Object.assign(found, codes(document, property, at ? `${at}.${name}` : name));
  }
  if (schema.items) Object.assign(found, codes(document, schema.items as Json, `${at}[]`));
  return found;
}

describe.skipIf(!existsSync(OPENAPI_PATH))('AI contract against ai/openapi.json', () => {
  const document = existsSync(OPENAPI_PATH)
    ? (JSON.parse(readFileSync(OPENAPI_PATH, 'utf8')) as Json)
    : {};
  const paths = (document.paths ?? {}) as Record<string, { post?: Json }>;

  it.each(Object.keys(CONTRACT))('%s is offered by the service', (endpoint) => {
    expect(paths[endpoint]?.post).toBeDefined();
  });

  it.each(Object.entries(CONTRACT))(
    '%s: the backend sends every field the service requires, and none it does not know',
    (endpoint, { request }) => {
      const theirs = shape(document, body(document, paths[endpoint]?.post as Json, 'request'));
      const sent = ours(request, 'output');
      expect(sent.properties).toEqual(expect.arrayContaining(theirs.required));
      expect(theirs.properties).toEqual(expect.arrayContaining(sent.properties));
    },
  );

  it.each(Object.entries(CONTRACT))(
    '%s: the service answers every field the backend requires',
    (endpoint, { response }) => {
      const theirs = shape(document, body(document, paths[endpoint]?.post as Json, 'response'));
      const read = ours(response, 'input');
      expect(theirs.properties).toEqual(expect.arrayContaining(read.required));
    },
  );

  it.each(Object.entries(CONTRACT))(
    '%s: both sides know the same codes (categories, hazards, verdicts)',
    (endpoint, { request, response }) => {
      const operation = paths[endpoint]?.post as Json;
      const json = (schema: z.ZodType, io: 'input' | 'output') =>
        codes({}, z.toJSONSchema(schema, { io, unrepresentable: 'any' }) as Json);
      expect(json(request, 'output')).toEqual(
        codes(document, body(document, operation, 'request')),
      );
      expect(json(response, 'input')).toEqual(
        codes(document, body(document, operation, 'response')),
      );
    },
  );

  it('reads every optional field the service adds to an analysis', () => {
    const theirs = shape(
      document,
      body(document, paths[AI_ENDPOINTS.analyzeReport]?.post as Json, 'response'),
    );
    const read = ours(analyzeReportResponseSchema, 'input');
    expect(read.properties).toEqual(expect.arrayContaining(theirs.properties));
  });
});

describe('optional analysis fields', () => {
  const answer = {
    valid: true,
    category: 'pothole',
    severity: 'high',
    title: { en: 'Pothole' },
    description: null,
    confidence: 0.9,
  };

  it('keeps the answer when an optional field is malformed', () => {
    const parsed = analyzeReportResponseSchema.parse({
      ...answer,
      hazards: ['not_a_hazard'],
      sceneDescription: 42,
      meta: { model: 'm' },
    });
    expect(parsed).toMatchObject(answer);
    expect(parsed.hazards).toBeUndefined();
    expect(parsed.sceneDescription).toBeUndefined();
    expect(parsed.meta).toBeUndefined();
  });

  it('keeps the hazards it knows when the service names one it does not', () => {
    const parsed = analyzeReportResponseSchema.parse({
      ...answer,
      hazards: ['electrical', 'not_a_hazard'],
    });
    // One new code must not cost an issue the hazard that lifts its priority.
    expect(parsed.hazards).toEqual(['electrical']);
  });

  it('reads the optional fields when they are well formed', () => {
    const parsed = analyzeReportResponseSchema.parse({
      ...answer,
      hazards: ['traffic_hazard'],
      instructionsInInput: true,
    });
    expect(parsed.hazards).toEqual(['traffic_hazard']);
    expect(parsed.instructionsInInput).toBe(true);
  });

  it('refuses, on the side that sends, the malformed field the reader only drops', () => {
    const embedding = { model: 'm', dimensions: 3, vector: [0.1, 0.2] };
    expect(analysisExtrasSchema.safeParse({ embedding }).success).toBe(false);
    expect(analysisExtrasSchema.safeParse({ hazards: ['not_a_hazard'] }).success).toBe(false);
    expect(analyzeReportResponseSchema.parse({ ...answer, embedding }).embedding).toBeUndefined();
  });

  it('lets the sender leave any of them out, and names the fields the reader reads', () => {
    expect(analysisExtrasSchema.parse({})).toEqual({});
    const required = Object.keys(answer);
    const read = Object.keys(analyzeReportResponseSchema.shape).filter(
      (field) => !required.includes(field),
    );
    expect(Object.keys(analysisExtrasSchema.shape).sort()).toEqual(read.sort());
  });

  it('names a candidate exactly when a duplicate verdict is not "different"', () => {
    const base = { confidence: 0.8 };
    expect(
      matchDuplicateResponseSchema.safeParse({ ...base, verdict: 'same', issueId: null }).success,
    ).toBe(false);
    expect(
      matchDuplicateResponseSchema.safeParse({ ...base, verdict: 'different', issueId: null })
        .success,
    ).toBe(true);
  });
});

describe('what produced an answer', () => {
  const made = { model: 'vendor/model', promptVersion: 'task.v1', latencyMs: 1200 };
  const byRule = { model: null, promptVersion: null, latencyMs: 0 };
  const ANSWERS: [string, z.ZodType, object][] = [
    [
      AI_ENDPOINTS.analyzeReport,
      analyzeReportResponseSchema,
      {
        valid: true,
        category: 'pothole',
        severity: 'high',
        title: { en: 'Pothole' },
        description: null,
        confidence: 0.9,
      },
    ],
    [AI_ENDPOINTS.matchFieldRole, matchFieldRoleResponseSchema, { fieldRoleId: 'rol_roads' }],
    [AI_ENDPOINTS.translate, translateResponseSchema, { translations: { en: 'Pothole' } }],
    [
      AI_OPTIONAL_ENDPOINTS.matchDuplicate,
      matchDuplicateResponseSchema,
      { verdict: 'different', issueId: null, confidence: 0.9 },
    ],
    [
      AI_OPTIONAL_ENDPOINTS.verifyResolution,
      verifyResolutionResponseSchema,
      { verdict: 'resolved', confidence: 0.9 },
    ],
    [
      AI_OPTIONAL_ENDPOINTS.summarizeDigest,
      summarizeDigestResponseSchema,
      { headline: { en: 'A quiet week' }, summary: { en: 'Nothing new.' }, highlights: [] },
    ],
  ];

  it.each(ANSWERS)('%s may name the model and the prompt version', (_, schema, answer) => {
    expect(schema.parse({ ...answer, meta: made })).toEqual({ ...answer, meta: made });
  });

  it.each(ANSWERS)('%s may say that a rule decided and no model was asked', (_, schema, answer) => {
    expect(schema.parse({ ...answer, meta: byRule })).toEqual({ ...answer, meta: byRule });
  });

  it.each(ANSWERS)('%s keeps its answer when that note is malformed', (_, schema, answer) => {
    expect(schema.parse({ ...answer, meta: { model: 7 } })).toEqual(answer);
    expect(answerMetaSchema.safeParse({ model: 7 }).success).toBe(false);
  });
});
