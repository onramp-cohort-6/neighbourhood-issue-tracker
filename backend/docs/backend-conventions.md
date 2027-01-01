# Backend conventions

The rules the backend follows. If you are building the frontend or the AI package, sections
2, 3 and 4 are the ones that affect you.

## 1. Branches

The repo is shared by frontend, backend and AI, so each area keeps to its own branches.

- Every backend feature has its own branch: `backend/<feature>` (for example
  `backend/auth-staff`, `backend/reports-intake`).
- A branch reaches `main` only through a pull request, and only when it is tested: lint,
  typecheck, unit tests and end-to-end tests all green in CI.
- One feature per branch. A branch that depends on another unmerged branch opens its pull
  request against that branch, not `main`.

### Automatic checks

`pnpm install` (in `backend/`) turns on the git hooks in `backend/.githooks/`. They act only
when backend files are part of the commit or push, so the checks run without anyone
remembering them.

| When               | What runs                                                     | How                 |
| ------------------ | ------------------------------------------------------------- | ------------------- |
| Every commit       | Format check on the staged files, lint                        | `pre-commit` hook   |
| Every push         | Format, lint, build, typecheck, unit tests                    | `pre-push` hook     |
| Every pull request | All of the above plus database migration and end-to-end tests | CI (GitHub Actions) |
| Before a merge     | CI must be green on the pull request                          | Reviewer / author   |

- `pnpm verify:quick` runs what the push hook runs.
- `pnpm verify` runs everything CI runs, locally (needs Docker).
- A hook can be skipped once with `--no-verify`. CI cannot be skipped.
- Personal hooks: a script at `.git/hooks-local/<hook-name>` runs before the shared hook and
  is never committed.

## 2. Messages are codes, not text

The backend never returns text meant to be shown to a user. It returns stable **codes**, and
the frontend turns a code into a sentence in the user's language. Adding a language therefore
needs no backend change.

**Errors** carry a `code`:

```json
{ "error": { "code": "RATE_LIMITED", "message": "...", "details": {}, "requestId": "req_..." } }
```

**Validation problems** (`VALIDATION_FAILED`) list one entry per bad field, each with its own
code and the values needed to build the message:

```json
{
  "error": {
    "code": "VALIDATION_FAILED",
    "message": "Request validation failed",
    "details": {
      "fields": [
        {
          "path": "lat",
          "code": "TOO_BIG",
          "params": { "maximum": 90, "inclusive": true, "kind": "number" },
          "message": "..."
        },
        { "path": "title", "code": "REQUIRED", "params": {}, "message": "..." }
      ]
    },
    "requestId": "req_8f2a41c09d3b7e65"
  }
}
```

| Validation code         | Means                                  | `params`                       |
| ----------------------- | -------------------------------------- | ------------------------------ |
| `REQUIRED`              | The field is missing                   |                                |
| `INVALID_TYPE`          | Wrong kind of value                    | `expected`                     |
| `TOO_SMALL`             | Below the minimum / too short          | `minimum`, `inclusive`, `kind` |
| `TOO_BIG`               | Above the maximum / too long           | `maximum`, `inclusive`, `kind` |
| `INVALID_FORMAT`        | Wrong format                           | `format` (email, url, ...)     |
| `INVALID_VALUE`         | Not one of the allowed values          | `allowed`                      |
| `UNKNOWN_FIELD`         | A field the endpoint does not accept   | `keys`                         |
| `UNSUPPORTED_LANGUAGE`  | A language code we do not support      | `supported`                    |
| `AT_LEAST_ONE_LANGUAGE` | A multilingual field with no language  | `supported`                    |
| `INVALID`               | Any other rule; show a generic message |                                |

The `message` fields are English and exist for developers reading logs. **Do not display them.**

The codes and the function that produces them (`toValidationIssues`) live in
`packages/shared`, so the frontend can run the same zod schema in a form and get the identical
codes before sending the request.

What the backend does translate: text it sends out itself (emails, push notifications), from
its own templates.

## 3. Languages

English, Arabic and French today; more later. The list is in
`packages/shared/src/locale.ts`.

### In the API

A multilingual field is an object keyed by language code:

```json
{ "name": { "en": "Demo Municipality", "ar": "بلدية تجريبية" } }
```

- **Reading:** any language may be missing. Use `pickLocalized(name, userLanguage)` from
  `packages/shared`: it returns the wanted language, else falls back (Arabic, English, French),
  and tells you which language it used so you can set the text direction (`isRtl`).
- **Writing:** send only the languages you have. At least one is required. The translation
  model fills in the others.

### In the database

A field called `name` is five columns:

| Column      | Type     | Holds                                                 |
| ----------- | -------- | ----------------------------------------------------- |
| `name_en`   | `text`   | English                                               |
| `name_ar`   | `text`   | Arabic                                                |
| `name_fr`   | `text`   | French                                                |
| `name_i18n` | `jsonb`  | Every other language: `{ "hy": "...", "ku": "..." }`  |
| `name_mt`   | `text[]` | Languages written by the translation model: `{en,fr}` |

The three core languages are real columns so they can be indexed, searched and sorted. Other
languages share the JSON column, so **supporting a new language is one line in `locale.ts` and
no migration**. A `CHECK` constraint guarantees at least one language is present.
`toLocalizedText` / `toLocalizedColumns` in `packages/db` convert between the columns and the
API object.

### Translation

- When a person leaves languages empty, `completeTranslations` asks the translation model for
  the missing ones and records them in `<field>_mt`.
- It always translates from text a person wrote, never from an earlier machine translation.
- When a person edits a language (`applyHumanEdit`), it leaves `<field>_mt`, and the model
  never overwrites it again. This is how staff correct a title or a bad translation:
  `PATCH /v1/staff/issues/{id}/texts` for an issue, `PATCH /v1/staff/field-roles/{id}` for
  a team. Only the languages sent change. The other languages a person wrote stay; the
  ones the model wrote are removed, because they said what the old text said, and the
  worker writes them again from the new text.
- Responses say which languages nobody has checked: `machineTranslated` on a staff issue
  (`title`, `description`) and on a team (`name`, `description`).
- The model is reached through the `Translator` interface in `packages/shared`. The AI package
  implements it; it must never throw, and a language it cannot translate is simply left out.
- Translation runs in the worker, after the request has been answered.

### Adding a language

1. Add its code to `EXTRA_LOCALES` in `packages/shared/src/locale.ts`.
2. Add its translations to the frontend's message files.

Nothing else changes: no migration, no new endpoint.

## 4. Swagger is the contract

Run the API (`pnpm dev`) and open **http://localhost:3000/v1/docs**. The machine-readable spec
is at `/v1/docs-json`; generate a typed client from it.

The page is meant to answer every question the frontend has about the backend. The top of the
page explains what is shared by all endpoints: conventions, roles, the error format with every
error code, every validation code, languages and issue statuses. Then each endpoint states:

| Section         | Answers                                                                   |
| --------------- | ------------------------------------------------------------------------- |
| Description     | What it does                                                              |
| **When to use** | At which point in a screen or flow to call it                             |
| **Used by**     | Resident app, staff dashboard, master admin dashboard or operations       |
| **Access**      | Public, anonymous resident (device ID), or which staff roles              |
| Notes           | Side effects, caching, limits                                             |
| Validation      | Every field, whether it is required, each rule and the code it fails with |
| Errors          | Every error code it can return, and when                                  |
| Responses       | The response shape with an example, and an example of each error          |

### For backend work

Every route is documented with the `ApiDoc` decorator
(`apps/api/src/common/docs/api-doc.decorator.ts`). It takes the **same zod schemas the route
validates with**, so the validation table and parameter list are generated, not written by hand,
and cannot drift from the code.

```ts
@Get('resolve')
@ApiDoc({
  summary: 'Which municipality handles this location?',
  description: 'Finds the municipality whose boundary contains a point.',
  whenToUse: 'After the location of a report is known and before submitting.',
  usedBy: ['resident-app'],
  access: 'public', // or 'device', or ['field_officer', 'municipality_manager']
  query: latLngSchema,
  response: { description: '...', schema: resolveResponseSchema, example: { ... } },
  errors: [{ code: 'NOT_FOUND', when: 'The issue does not exist.' }],
})
```

- `VALIDATION_FAILED`, `UNAUTHENTICATED`, `FORBIDDEN` and `INTERNAL` are added automatically
  where they apply. List only the errors specific to the endpoint.
- A rule zod cannot express as a schema (a cross-field check) is declared on the schema with
  `.meta({ 'x-rules': [{ rule: '...', code: '...' }] })` so it still appears in the table.
- **A route is not done until its `ApiDoc` is complete.** `apps/api/test/openapi.e2e-spec.ts`
  fails the build when a route is missing any section, and its route list must be updated
  when a route is added.
