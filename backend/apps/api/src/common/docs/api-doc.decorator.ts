import { applyDecorators, SetMetadata } from '@nestjs/common';
import {
  ApiBearerAuth,
  ApiBody,
  ApiConsumes,
  ApiHeader,
  ApiOperation,
  ApiParam,
  ApiQuery,
  ApiResponse,
} from '@nestjs/swagger';
import {
  DEVICE_ID_HEADER,
  DEVICE_ID_PATTERN,
  ERROR_CODES,
  ERROR_INFO,
  type ErrorCode,
  type StaffRole,
} from '@nit/shared';
import type { z } from 'zod';
import {
  describeFields,
  toOpenApiSchema,
  toRequestSchema,
  validationTable,
  type FieldDoc,
  type OpenApiSchema,
} from './validation-docs.js';

/** Who may call an endpoint. Read by the docs and enforced by the global AccessGuard. */
export type Access =
  /** Anyone. No login and no device ID. */
  | 'public'
  /** An anonymous resident, identified by the `X-Device-Id` header. */
  | 'device'
  /** A monitoring tool, with the `METRICS_TOKEN` setting as bearer token. */
  | 'operations'
  /** Signed-in staff holding one of these roles. */
  | readonly StaffRole[];

export const ACCESS_KEY = 'nit:access';

/** Name of the bearer scheme in the OpenAPI document ("Authorize" button in Swagger). */
export const STAFF_AUTH_SCHEME = 'staff';

export function isStaffAccess(access: Access): access is readonly StaffRole[] {
  return typeof access !== 'string';
}

const CLIENTS = {
  'resident-app': 'Resident app',
  'staff-dashboard': 'Staff dashboard',
  'admin-dashboard': 'Master admin dashboard',
  operations: 'Operations (monitoring, deployment)',
} as const;
export type Client = keyof typeof CLIENTS;

const ROLE_LABELS: Record<StaffRole, string> = {
  field_officer: 'Field officer',
  municipality_manager: 'Municipality manager',
  viewer: 'Viewer (read-only)',
  master_admin: 'Master admin',
};

export interface ApiDocOptions {
  /** One line, shown in the endpoint list. */
  summary: string;
  /** What the endpoint does. */
  description: string;
  /** When the frontend should call it. */
  whenToUse: string;
  usedBy: readonly Client[];
  access: Access;
  /** Request schemas: the same zod schemas the validation pipe uses. */
  query?: z.ZodType;
  params?: z.ZodType;
  body?: z.ZodType;
  response: {
    status?: number;
    description: string;
    schema: z.ZodType;
    example?: unknown;
  };
  /**
   * Errors this endpoint can return beyond the automatic ones. Give `when` to say
   * what triggers it here. VALIDATION_FAILED, UNAUTHENTICATED, FORBIDDEN and INTERNAL
   * are added automatically where they apply.
   */
  errors?: readonly (ErrorCode | { code: ErrorCode; when: string })[];
  /** Anything else the caller must know (side effects, caching, limits). */
  notes?: readonly string[];
  /**
   * The request is multipart with files in `field`. `body` then describes the text
   * fields sent alongside them.
   */
  upload?: {
    field: string;
    minFiles: number;
    maxFiles: number;
    maxBytes: number;
    contentTypes: readonly string[];
  };
}

function accessText(access: Access): string {
  if (access === 'public') return 'Public. No login and no device ID needed.';
  if (access === 'device') {
    return `Anonymous resident. Send the \`${DEVICE_ID_HEADER}\` header (from \`POST /v1/devices\`); no account needed.`;
  }
  if (access === 'operations') {
    return 'Monitoring only: send `Authorization: Bearer <METRICS_TOKEN>`, a setting of the server. Staff tokens do not work here.';
  }
  const roles = access.map((role) => ROLE_LABELS[role]).join(', ');
  return `Staff sign-in required: send \`Authorization: Bearer <accessToken>\` from \`POST /v1/auth/sign-in\`. Allowed roles: ${roles}. Any other role gets \`FORBIDDEN\`.`;
}

function errorList(options: ApiDocOptions): { code: ErrorCode; when: string }[] {
  const errors: { code: ErrorCode; when: string }[] = [];
  const add = (code: ErrorCode, when: string = ERROR_INFO[code].meaning) => {
    if (!errors.some((error) => error.code === code)) errors.push({ code, when });
  };

  if (options.query || options.params || options.body || options.upload) {
    add('VALIDATION_FAILED');
  }
  if (options.upload) {
    add(
      'FILE_TOO_LARGE',
      `A file is over ${options.upload.maxBytes / 1024 / 1024} MB. \`details.maxBytes\` has the limit.`,
    );
    add(
      'UNSUPPORTED_FILE_TYPE',
      `A file is not ${options.upload.contentTypes.join(', ')} (checked from its content, not its name).`,
    );
  }
  if (options.access === 'device') {
    add(
      'INVALID_DEVICE_ID',
      `The \`${DEVICE_ID_HEADER}\` header is missing or was not issued by this server.`,
    );
  }
  if (options.access === 'operations') {
    add('UNAUTHENTICATED', 'The token is missing or wrong.');
    add('NOT_FOUND', 'The server has no `METRICS_TOKEN`, so the route is off.');
  }
  if (isStaffAccess(options.access)) {
    add('UNAUTHENTICATED', 'No access token, or it is invalid or expired. Refresh it, then retry.');
    add('FORBIDDEN', 'Signed in, but the role is not one of the allowed roles.');
  }
  for (const error of options.errors ?? []) {
    if (typeof error === 'string') {
      add(error);
      continue;
    }
    // A route-specific reason for an automatic code (e.g. FORBIDDEN) is added to it.
    const existing = errors.find((listed) => listed.code === error.code);
    if (existing) existing.when = `${existing.when} Also: ${error.when}`;
    else add(error.code, error.when);
  }
  add('INTERNAL');
  return errors.sort((a, b) => ERROR_CODES[a.code] - ERROR_CODES[b.code]);
}

function errorExample(code: ErrorCode) {
  const details =
    code === 'VALIDATION_FAILED'
      ? {
          details: {
            fields: [
              {
                path: 'fieldName',
                code: 'REQUIRED',
                params: {},
                message: 'English, for developers',
              },
            ],
          },
        }
      : {};
  return {
    error: {
      code,
      message: 'English, for developers only',
      ...details,
      requestId: 'req_8f2a41c09d3b7e65',
    },
  };
}

const ERROR_BODY_SCHEMA = {
  type: 'object',
  required: ['error'],
  properties: {
    error: {
      type: 'object',
      required: ['code', 'message', 'requestId'],
      properties: {
        code: { type: 'string', enum: Object.keys(ERROR_CODES), description: 'Translate by this.' },
        message: { type: 'string', description: 'English, for developers. Do not display.' },
        details: { type: 'object', description: 'Extra data for the code, e.g. `fields`.' },
        requestId: { type: 'string', description: 'Quote it when reporting a bug.' },
      },
    },
  },
};

function requestFields(options: ApiDocOptions) {
  const collect = (schema: z.ZodType | undefined, where: string) =>
    schema ? describeFields(toRequestSchema(schema)).map((field) => ({ where, field })) : [];
  const files = options.upload
    ? [
        {
          where: 'body',
          field: {
            path: options.upload.field,
            type: 'file[]',
            required: options.upload.minFiles > 0,
            description: `${options.upload.contentTypes.join(', ')}; up to ${options.upload.maxBytes / 1024 / 1024} MB each.`,
            rules: [
              ...(options.upload.minFiles > 0
                ? [{ rule: 'required', code: 'REQUIRED' as const }]
                : []),
              { rule: `min ${options.upload.minFiles} files`, code: 'TOO_SMALL' as const },
              { rule: `max ${options.upload.maxFiles} files`, code: 'TOO_BIG' as const },
            ],
          },
        },
      ]
    : [];
  return [
    ...collect(options.params, 'path'),
    ...collect(options.query, 'query'),
    ...collect(options.body, 'body'),
    ...files,
  ];
}

function multipartBody(options: ApiDocOptions): Record<string, unknown> {
  const upload = options.upload!;
  const fields = options.body ? toRequestSchema(options.body) : { properties: {}, required: [] };
  return {
    type: 'object',
    required: [...(fields.required ?? []), ...(upload.minFiles > 0 ? [upload.field] : [])],
    properties: {
      ...fields.properties,
      [upload.field]: {
        type: 'array',
        minItems: upload.minFiles,
        maxItems: upload.maxFiles,
        items: { type: 'string', format: 'binary' },
        description: `${upload.contentTypes.join(', ')}; up to ${upload.maxBytes / 1024 / 1024} MB each.`,
      },
    },
  };
}

function buildDescription(options: ApiDocOptions): string {
  const fields = requestFields(options);
  const errors = errorList(options);
  const sections = [
    options.description,
    `**When to use:** ${options.whenToUse}`,
    `**Used by:** ${options.usedBy.map((client) => CLIENTS[client]).join(', ')}`,
    `**Access:** ${accessText(options.access)}`,
  ];
  if (options.notes?.length) {
    sections.push(`**Notes:**\n${options.notes.map((note) => `- ${note}`).join('\n')}`);
  }
  sections.push(
    fields.length > 0
      ? `### Validation\n\nFailures return \`400 VALIDATION_FAILED\` with one entry per field in \`error.details.fields\`.\n\n${validationTable(fields)}`
      : '### Validation\n\nNo input to validate.',
  );
  sections.push(
    [
      '### Errors',
      '',
      '| HTTP | Code | When |',
      '| --- | --- | --- |',
      ...errors.map(({ code, when }) => `| ${ERROR_CODES[code]} | \`${code}\` | ${when} |`),
    ].join('\n'),
  );
  return sections.join('\n\n');
}

function parameterDecorators(schema: z.ZodType | undefined, where: 'query' | 'path') {
  if (!schema) return [];
  const root = toRequestSchema(schema);
  return Object.entries(root.properties ?? {}).map(([name, property]) => {
    const { description, ...rest } = property;
    const parameter = {
      name,
      required: (root.required ?? []).includes(name),
      description: description ?? fieldSummary(describeFields(root), name),
      schema: rest as Record<string, unknown>,
      // Lists are sent as one comma-separated value: `status=reported,resolved`.
      ...(where === 'query' && rest.type === 'array'
        ? { style: 'form' as const, explode: false }
        : {}),
    } as const;
    return where === 'query' ? ApiQuery(parameter) : ApiParam(parameter);
  });
}

function fieldSummary(fields: FieldDoc[], name: string): string {
  return fields.find((field) => field.path === name)?.description ?? '';
}

/**
 * Documents an endpoint completely: what it does, when to call it, who uses it, the
 * access it needs, every validation rule with its code, and every error.
 *
 * Every route must have one. `test/openapi.e2e-spec.ts` fails if a route is missing it.
 */
export function ApiDoc(options: ApiDocOptions): MethodDecorator {
  const errors = errorList(options);
  const byStatus = new Map<number, ErrorCode[]>();
  for (const { code } of errors) {
    byStatus.set(ERROR_CODES[code], [...(byStatus.get(ERROR_CODES[code]) ?? []), code]);
  }

  const errorResponses = [...byStatus].map(([status, codes]) =>
    ApiResponse({
      status,
      description: codes.map((code) => `\`${code}\``).join(' or '),
      content: {
        'application/json': {
          schema: ERROR_BODY_SCHEMA,
          examples: Object.fromEntries(codes.map((code) => [code, { value: errorExample(code) }])),
        },
      },
    }),
  );

  const success = toOpenApiSchema(options.response.schema) as OpenApiSchema;
  return applyDecorators(
    SetMetadata(ACCESS_KEY, options.access),
    ApiOperation({ summary: options.summary, description: buildDescription(options) }),
    ...(options.access === 'device'
      ? [
          ApiHeader({
            name: DEVICE_ID_HEADER,
            required: true,
            description: 'Anonymous device ID from `POST /v1/devices`.',
            schema: { type: 'string', pattern: DEVICE_ID_PATTERN.source },
          }),
        ]
      : []),
    ...(isStaffAccess(options.access) ? [ApiBearerAuth(STAFF_AUTH_SCHEME)] : []),
    ...parameterDecorators(options.params, 'path'),
    ...parameterDecorators(options.query, 'query'),
    ...(options.upload
      ? [ApiConsumes('multipart/form-data'), ApiBody({ schema: multipartBody(options) })]
      : options.body
        ? [ApiBody({ schema: toRequestSchema(options.body) as Record<string, unknown> })]
        : []),
    ApiResponse({
      status: options.response.status ?? 200,
      description: options.response.description,
      content: {
        'application/json': {
          schema: success as Record<string, unknown>,
          ...(options.response.example === undefined ? {} : { example: options.response.example }),
        },
      },
    }),
    ...errorResponses,
  );
}
