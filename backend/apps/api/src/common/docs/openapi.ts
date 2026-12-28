import type { INestApplication } from '@nestjs/common';
import { DocumentBuilder, SwaggerModule, type OpenAPIObject } from '@nestjs/swagger';
import {
  CORE_LOCALES,
  ERROR_CODES,
  ERROR_INFO,
  FALLBACK_LOCALES,
  ISSUE_STATUSES,
  SUPPORTED_LOCALES,
  VALIDATION_CODES,
  allowedTransitions,
  type ErrorCode,
  type ValidationCode,
} from '@nit/shared';
import { STAFF_AUTH_SCHEME } from './api-doc.decorator.js';

export const DOCS_PATH = 'v1/docs';

const errorRows = (Object.keys(ERROR_CODES) as ErrorCode[])
  .sort((a, b) => ERROR_CODES[a] - ERROR_CODES[b])
  .map(
    (code) =>
      `| ${ERROR_CODES[code]} | \`${code}\` | ${ERROR_INFO[code].meaning} | ${ERROR_INFO[code].frontend} |`,
  )
  .join('\n');

const validationRows = (Object.keys(VALIDATION_CODES) as ValidationCode[])
  .map(
    (code) =>
      `| \`${code}\` | ${VALIDATION_CODES[code].meaning} | ${VALIDATION_CODES[code].params || '—'} |`,
  )
  .join('\n');

const statusRows = ISSUE_STATUSES.map(
  (status) =>
    `| \`${status}\` | ${
      allowedTransitions(status)
        .map((next) => `\`${next}\``)
        .join(', ') || '— (final)'
    } |`,
).join('\n');

// Generated from the same constants the code uses, so this page cannot go stale.
const DESCRIPTION = `
Everything the frontend needs from the backend. Each endpoint below states **what it does,
when to use it, who uses it, the access it needs, every validation rule with the code it
fails with, and every error it can return.**

Machine-readable spec: [\`/${DOCS_PATH}-json\`](/${DOCS_PATH}-json) (generate a typed client from it).

## Conventions

- Base path \`/v1\`. JSON only. Fields are camelCase. IDs are strings with a type prefix (\`mun_demo\`).
- Times are ISO 8601 in UTC.
- Every response has an \`X-Request-Id\` header. Include it when reporting a bug.
- Lists return \`{ "items": [...], "nextCursor": "..." }\`. Pass \`nextCursor\` back as \`?cursor=\`; \`null\` means the end.

## Who can call what

Each endpoint's **Access** line is one of:

| Access | Means |
| --- | --- |
| Public | No login and no device ID. |
| Anonymous resident | Send the \`X-Device-Id\` header, issued once by \`POST /v1/devices\`. No account. Limited to 10 reports a day (midnight to midnight, Lebanon time); over the limit returns \`429 RATE_LIMITED\` with \`Retry-After\`. A missing or unknown ID returns \`401 INVALID_DEVICE_ID\`. |
| Staff | Signed in: send \`Authorization: Bearer <accessToken>\` from \`POST /v1/auth/sign-in\`, with one of the listed roles. A missing or expired token returns \`401 UNAUTHENTICATED\`: call \`POST /v1/auth/refresh\` once, then retry. In Swagger, use **Authorize**. |

| Role | Who | Scope |
| --- | --- | --- |
| \`resident\` | Anonymous reporter | Own reports, through a private link |
| \`field_officer\` | Municipal staff assigned to a role (roads, electricity, ...) | Tickets routed to their role, in their municipality |
| \`municipality_manager\` | Manages field officers and roles | Their municipality |
| \`viewer\` | Municipal staff who only read (mayor, council member, auditor) | Every issue of their municipality, read-only |
| \`master_admin\` | Platform owner | Every municipality |

## Messages are codes, not text

The backend never returns text to show a user. It returns **codes**; the frontend maps a code
to a sentence in the user's language. The \`message\` fields are English and for developers only.

### Error format

Every error, from every endpoint, has this shape:

\`\`\`json
{
  "error": {
    "code": "RATE_LIMITED",
    "message": "English, for developers only",
    "details": { "dailyLimit": 10 },
    "requestId": "req_8f2a41c09d3b7e65"
  }
}
\`\`\`

| HTTP | Code | Means | Frontend should |
| --- | --- | --- | --- |
${errorRows}

### Validation errors

A \`400 VALIDATION_FAILED\` lists every bad field in \`error.details.fields\`:

\`\`\`json
{ "path": "location.lat", "code": "TOO_BIG", "params": { "maximum": 90, "inclusive": true, "kind": "number" }, "message": "..." }
\`\`\`

Build the message from \`code\` + \`params\` (for example \`TOO_BIG\` and \`maximum: 90\` → "Must be at most 90").
\`path\` is the field name, with dots for nested fields; it is empty when the whole object is wrong.

| Code | Means | \`params\` |
| --- | --- | --- |
${validationRows}

## Languages

Supported: ${SUPPORTED_LOCALES.map((locale) => `\`${locale}\``).join(', ')}.

A multilingual field is an object keyed by language code:

\`\`\`json
{ "name": { "en": "Demo Municipality", "ar": "بلدية تجريبية" } }
\`\`\`

- **Reading:** any language may be missing. Show the user's language, else fall back in this
  order: ${FALLBACK_LOCALES.map((locale) => `\`${locale}\``).join(' → ')}, else any language present.
  (\`pickLocalized\` in \`@nit/shared\` does this and tells you which language it used.)
- **Writing:** send only the languages you have (at least one). The translation model fills in
  the rest; staff can correct a translation later.
- Core languages (${CORE_LOCALES.map((locale) => `\`${locale}\``).join(', ')}) are always candidates; more can be added without an API change.

## Issue statuses

| Status | Can move to |
| --- | --- |
${statusRows}

A move that is not in this table returns \`422 INVALID_TRANSITION\`.
`;

/** The OpenAPI document served at /v1/docs. */
export function buildOpenApiDocument(app: INestApplication): OpenAPIObject {
  const config = new DocumentBuilder()
    .setTitle('Neighbourhood Issue Tracker API')
    .setDescription(DESCRIPTION)
    .setVersion('0.1.0')
    .addBearerAuth(
      {
        type: 'http',
        scheme: 'bearer',
        bearerFormat: 'JWT',
        description: 'Access token from `POST /v1/auth/sign-in`.',
      },
      STAFF_AUTH_SCHEME,
    )
    .addTag('auth', 'Staff sign-in, token refresh and sign-out.')
    .addTag('geo', 'Which municipality a location belongs to.')
    .addTag('reports', 'What residents send: intake and "my reports".')
    .addTag('media', 'Photos, through signed links the API hands out.')
    .addTag(
      'staff: issues',
      "A municipality's issues: list, detail, status, assignment, dashboard numbers.",
    )
    .addTag('staff: team', "A municipality's field roles and staff.")
    .addTag('map', 'The public map: issues across every municipality.')
    .addTag('admin', 'For the platform admin.')
    .addTag('municipalities', 'Municipalities that are live on the platform.')
    .addTag('health', 'Is the backend up? For monitoring, not for the apps.')
    .build();
  return SwaggerModule.createDocument(app, config);
}

export const DOCS_LIGHT_MODE_SCRIPT_PATH = `/${DOCS_PATH}-light.js`;

// Swagger UI turns itself dark when the browser prefers a dark theme. This answers "no" to
// that one question, so the page always opens light; the bulb in its top bar still switches.
const DOCS_LIGHT_MODE_SCRIPT = `(function () {
  var matchMedia = window.matchMedia.bind(window);
  var noop = function () {};
  window.matchMedia = function (query) {
    if (!/prefers-color-scheme:\\s*dark/.test(String(query))) return matchMedia(query);
    return {
      matches: false,
      media: query,
      onchange: null,
      addEventListener: noop,
      removeEventListener: noop,
      addListener: noop,
      removeListener: noop,
      dispatchEvent: function () { return false; },
    };
  };
})();
`;

export function setupOpenApi(app: INestApplication): void {
  // Served as a file because the page's content security policy refuses inline scripts.
  app
    .getHttpAdapter()
    .get(
      DOCS_LIGHT_MODE_SCRIPT_PATH,
      (_request: unknown, response: { type(type: string): { send(body: string): void } }) => {
        response.type('application/javascript').send(DOCS_LIGHT_MODE_SCRIPT);
      },
    );
  SwaggerModule.setup(DOCS_PATH, app, buildOpenApiDocument(app), {
    customSiteTitle: 'Neighbourhood Issue Tracker API',
    customJs: DOCS_LIGHT_MODE_SCRIPT_PATH,
    // In dark mode (the reader's own choice) Swagger UI leaves table cells in endpoint descriptions dark-on-dark.
    customCss: 'html.dark-mode .swagger-ui .opblock-description table td { color: #e4e6e6; }',
    swaggerOptions: { docExpansion: 'list', tagsSorter: 'alpha', displayRequestDuration: true },
  });
}
