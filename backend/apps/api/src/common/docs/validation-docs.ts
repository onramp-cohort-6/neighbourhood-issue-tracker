import type { ValidationCode } from '@nit/shared';
import { z } from 'zod';

/** The part of an OpenAPI 3.0 schema this file reads. */
export interface OpenApiSchema {
  type?: string;
  description?: string;
  properties?: Record<string, OpenApiSchema>;
  required?: string[];
  additionalProperties?: boolean | OpenApiSchema;
  items?: OpenApiSchema;
  enum?: unknown[];
  format?: string;
  pattern?: string;
  minimum?: number;
  maximum?: number;
  exclusiveMinimum?: boolean;
  exclusiveMaximum?: boolean;
  minLength?: number;
  maxLength?: number;
  minItems?: number;
  maxItems?: number;
  /** Rules a schema cannot express, declared on the zod schema with `.meta({ 'x-rules': [...] })`. */
  'x-rules'?: { rule: string; code: ValidationCode }[];
  [key: string]: unknown;
}

/** zod schema -> OpenAPI 3.0 schema. The same schema validates the request, so docs cannot drift. */
export function toOpenApiSchema(schema: z.ZodType): OpenApiSchema {
  return z.toJSONSchema(schema, {
    target: 'openapi-3.0',
    unrepresentable: 'any',
  }) as OpenApiSchema;
}

/**
 * A request schema as the caller sees it. What a field must look like comes from the
 * checked value; whether it must be sent comes from the input, so a field with a default
 * is optional. Fields the server converts (a cursor, `true` in a query) have no type of
 * their own after that, so they show the type that is sent.
 */
export function toRequestSchema(schema: z.ZodType): OpenApiSchema {
  const checked = toOpenApiSchema(schema);
  if (!checked.properties) return checked;
  const sent = z.toJSONSchema(schema, {
    target: 'openapi-3.0',
    unrepresentable: 'any',
    io: 'input',
  }) as OpenApiSchema;
  const { required: _required, ...rest } = checked;
  return {
    ...rest,
    ...(sent.required?.length ? { required: sent.required } : {}),
    properties: Object.fromEntries(
      Object.entries(checked.properties).map(([name, property]) => {
        const typed = ['type', 'enum', 'anyOf', 'oneOf', 'allOf'].some((key) => key in property);
        return [name, typed ? property : { ...sent.properties?.[name], ...property }];
      }),
    ),
  };
}

export interface FieldRule {
  rule: string;
  code: ValidationCode;
}

export interface FieldDoc {
  path: string;
  type: string;
  required: boolean;
  description: string;
  rules: FieldRule[];
}

function typeOf(schema: OpenApiSchema): string {
  if (schema.enum) return 'enum';
  if (schema.type === 'array') return `${typeOf(schema.items ?? {})}[]`;
  if (schema.type === 'object' && schema.additionalProperties && !schema.properties) return 'map';
  return schema.type ?? 'any';
}

function rulesOf(schema: OpenApiSchema): FieldRule[] {
  const rules: FieldRule[] = [];
  const unit = schema.type === 'string' ? ' characters' : schema.type === 'array' ? ' items' : '';
  const min = schema.minimum ?? schema.minLength ?? schema.minItems;
  const max = schema.maximum ?? schema.maxLength ?? schema.maxItems;

  if (min !== undefined && min > Number.MIN_SAFE_INTEGER) {
    const word = schema.exclusiveMinimum ? 'more than' : 'min';
    rules.push({ rule: `${word} ${min}${unit}`, code: 'TOO_SMALL' });
  }
  if (max !== undefined && max < Number.MAX_SAFE_INTEGER) {
    const word = schema.exclusiveMaximum ? 'less than' : 'max';
    rules.push({ rule: `${word} ${max}${unit}`, code: 'TOO_BIG' });
  }
  if (schema.enum) {
    rules.push({ rule: `one of: ${schema.enum.join(', ')}`, code: 'INVALID_VALUE' });
  }
  if (schema.format) rules.push({ rule: `format: ${schema.format}`, code: 'INVALID_FORMAT' });
  if (schema.pattern) rules.push({ rule: `matches ${schema.pattern}`, code: 'INVALID_FORMAT' });
  rules.push(...(schema['x-rules'] ?? []));
  return rules;
}

/**
 * Every field of a request schema with its rules and the validation code each rule
 * fails with. Nested objects are flattened to dot paths (`location.lat`).
 */
export function describeFields(schema: OpenApiSchema, prefix = '', required = true): FieldDoc[] {
  if (schema.type !== 'object' || !schema.properties) {
    if (prefix === '') return [];
    const self: FieldDoc = {
      path: prefix,
      type: typeOf(schema),
      required,
      description: schema.description ?? '',
      rules: rulesOf(schema),
    };
    const items = schema.type === 'array' && schema.items ? schema.items : undefined;
    return items?.type === 'object'
      ? [self, ...describeFields(items, `${prefix}[]`, true)]
      : [self];
  }

  const fields: FieldDoc[] = [];
  if (prefix !== '') {
    fields.push({
      path: prefix,
      type: 'object',
      required,
      description: schema.description ?? '',
      rules: rulesOf(schema),
    });
  }
  for (const [name, child] of Object.entries(schema.properties)) {
    const path = prefix === '' ? name : `${prefix}.${name}`;
    fields.push(...describeFields(child, path, (schema.required ?? []).includes(name)));
  }
  return fields;
}

const cell = (text: string) => text.replaceAll('|', '\\|').replaceAll('\n', ' ');

/** Markdown table of the validation rules, for the endpoint description. */
export function validationTable(fields: { where: string; field: FieldDoc }[]): string {
  const rows = fields.map(({ where, field }) => {
    const rules = [
      ...(field.required ? [{ rule: 'required', code: 'REQUIRED' }] : []),
      { rule: `type ${field.type}`, code: 'INVALID_TYPE' },
      ...field.rules,
    ];
    const rulesText = rules.map((rule) => `${cell(rule.rule)} → \`${rule.code}\``).join('<br>');
    return `| \`${field.path}\` | ${where} | ${field.required ? 'yes' : 'no'} | ${rulesText} | ${cell(field.description)} |`;
  });
  return [
    '| Field | In | Required | Rule → code when it fails | Description |',
    '| --- | --- | --- | --- | --- |',
    ...rows,
  ].join('\n');
}
