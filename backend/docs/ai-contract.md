# The AI service contract

How the backend and the AI service talk. The AI side (prompts, models, hosting) is
Maroun's; the backend owns the database, retries, queues and logging. The source of
truth is `packages/shared/src/ai-contract.ts`: the worker checks every answer against
those schemas, so this page and that file always agree.

## How it connects

- The AI runs as its own HTTP service, in any language.
- The worker calls it when `CIVIC_AI_URL` is set. Without it, the worker uses a
  built-in stand-in: keyword classification and no translation. Nothing else changes.
- Every request is `POST`, JSON, with:
  - `Authorization: Bearer <CIVIC_AI_TOKEN>`
  - `X-Contract-Version: 1`
  - `X-Request-Id`: the ID on the worker's log lines for the job (the request that queued
    it, or the job's own ID), so the two logs can be joined. Left out when there is none.
- Answer `200` with the response body below. Answer any non-2xx status when you could
  not do the work. Answer within 20 seconds.

## What happens when the AI fails

The backend never waits on the AI to accept a report, and never loses one:

| Failure                                                                                                       | What the backend does                                                                                                                                                                                                                                                                                                     |
| ------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `/analyze-report` is busy, down or too slow: a timeout, no connection, or status `429`, `502`, `503` or `504` | The report's job is run again after a backoff, three attempts in all. On the last one the row below applies.                                                                                                                                                                                                              |
| `/analyze-report` refuses the request or answers outside the contract (`400`, `401`, `422`, any other status) | The issue is still created, with category `other` and `needsReview: true`, so staff see it. Its history keeps the reason (`cause`: `status 422`, `TimeoutError`). A `401` is logged as an error: it is a wrong token, not a bad moment.                                                                                   |
| A report was made into an issue without an analysis (the row above)                                           | Every hour the worker sends the report to `/analyze-report` again, for seven days, as long as staff have not acted on the issue. An answer fills the issue in; it never merges or rejects it. Three failures of the report's own end it (a photo that cannot be fetched is one); an outage of the AI service counts none. |
| `/match-field-role` fails                                                                                     | The issue is created unassigned; the manager assigns it.                                                                                                                                                                                                                                                                  |
| `/translate` fails, or leaves a language out                                                                  | That language stays missing and is retried by the hourly sweep. Readers see the fallback language meanwhile.                                                                                                                                                                                                              |

At start the worker asks `GET /health` with its token (six tries, five seconds apart) and
logs an error when the service cannot be reached or refuses the token (`401`). Without
`CIVIC_AI_URL` it says, in production, that the stand-in analyses the reports. Nothing waits
on this check. The first time an optional endpoint answers `404`, the worker's log names it
and the switch that turns it on (`FEATURE_MATCH_DUPLICATE` and the like).

The reason of a failed call is logged and, for `/analyze-report`, kept in the issue's history:
the status with the service's error code (`status 429 BUDGET_REACHED`, `status 503 BUSY`), or
what kept the worker from an answer (`TimeoutError`, `TypeError ECONNREFUSED`). Only the code
of an error body is read.

## `POST /analyze-report`

What is in this report? Called once per new report, and again when the call failed for a
reason that may pass (see above).

Request:

```json
{
  "reportId": "rep_01jf3k8q2m7x9v4t6r1p0s5n8b",
  "municipalityId": "mun_demo",
  "description": "حفرة كبيرة قدام المدرسة",
  "locale": "ar",
  "photoUrls": ["https://api.example.org/v1/media/reports/2026/12/abc.jpg?exp=1765630000&sig=..."],
  "location": { "lat": 33.981, "lng": 35.634 }
}
```

- `description` may be null: a photo alone is a valid report.
- `photoUrls` are links you download; each works for one hour. JPEG, PNG or WebP.
- `locale` is the app's language when the resident wrote, not a guarantee of the
  text's language (Lebanese residents often mix Arabic, Arabizi, English and French).

Response:

```json
{
  "valid": true,
  "category": "pothole",
  "severity": "high",
  "title": { "en": "Large pothole near the school", "ar": "حفرة كبيرة قرب المدرسة" },
  "description": { "ar": "حفرة كبيرة قدام المدرسة", "en": "Big pothole in front of the school" },
  "confidence": 0.91
}
```

- `valid: false` for anything that is not a civic issue (spam, a selfie, a blank photo).
  The report is then rejected and never shown publicly, when the answer is sure: with a
  `confidence` below the worker's `AI_REVIEW_BELOW_CONFIDENCE`, or with
  `instructionsInInput`, the issue is created `reported` with `needsReview` and a person
  decides.
- `category` is one of: `pothole`, `road_damage`, `streetlight`, `garbage`, `water_leak`,
  `sewage`, `sidewalk`, `traffic_sign`, `fallen_tree`, `graffiti`, `stray_animals`, `other`.
- `severity` is one of: `low`, `medium`, `high`, `critical`.
- `title` and `description` are objects of language code to text. Give every language
  you can; the backend fills the rest through `/translate`.
- `confidence` is 0 to 1. It is kept in the issue history, for staff and for tuning the model.
  Below the worker's `AI_REVIEW_BELOW_CONFIDENCE` (0.9 unless set) the issue is marked
  `needsReview`, so staff check what the AI chose.

Optional fields. Send any of them, or none. One that is malformed is dropped on its own;
it never costs the rest of the answer. In `hazards`, only the codes the backend does not
know are dropped.

| Field                 | What it is                                                                                                                                                            |
| --------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `hazards`             | What makes it dangerous, as codes: `traffic_hazard`, `pedestrian_hazard`, `electrical`, `flooding`, `fire_risk`, `health_sanitation`, `structural`, `blocked_access`. |
| `detectedLocale`      | The language the resident really wrote in (`en`, `ar`, `fr`), when it is not the `locale` sent.                                                                       |
| `sceneDescription`    | What the photos show, in one or two sentences (600 characters at most). The backend sends it back in `/match-duplicate`.                                              |
| `instructionsInInput` | `true` when the report tries to give the model orders. Staff then review the issue.                                                                                   |
| `embedding`           | `{ "model", "dimensions", "vector" }`: the issue as a vector. Stored with the issue when it has 1024 values.                                                          |
| `meta`                | `{ "model", "promptVersion", "latencyMs" }`: what produced the analysis (see "What produced an answer"). Kept in the issue's history.                                 |

What the backend does with them:

- `hazards` are stored on the issue and raise its priority; one that can kill (`traffic_hazard`,
  `electrical`, `fire_risk`, `structural`) lifts the issue to at least 90 out of 100.
- `instructionsInInput: true` marks the issue `needsReview`, with the reason
  `INSTRUCTIONS_IN_INPUT` in its history. Such a report always becomes an issue of its own,
  never a +1 on another one, so a person sees it.
- `detectedLocale` tells which language of the description the resident wrote, so the
  others are marked as machine translations.
- `meta` and `hazards` are kept in the issue's `classified` history entry.

## What produced an answer

Every answer a model may have made can carry an optional `meta`: on `/analyze-report`,
`/match-field-role`, `/translate`, `/match-duplicate`, `/verify-resolution` and
`/summarize-digest`.

```json
{ "model": "google/gemini-3.8-flash", "promptVersion": "match-field-role.v1", "latencyMs": 2140 }
```

- `model` and `promptVersion` say what decided. Both are `null` when no model was asked:
  a rule decided (one team alone lists the category, no open issue was near enough, the
  photos could not be used, a week in which nothing happened) or the service runs without
  a model.
- `latencyMs` is how long the service took, from the request to the answer.
- It is a note, never a condition: a `meta` that is missing or malformed is dropped and
  the answer is used as it is.

The backend keeps the `meta` of an analysis, of the choice of a team, of a comparison of
two reports and of a check of a fix, each in the history entry of that step (`data.ai`). A
manager reads it back as `history[].ai` of `GET /v1/staff/issues/{id}`. The `meta` of a
digest is not kept; its `headline`, `summary` and `highlights` are.

## `POST /match-field-role`

Which team should handle this issue? Called after `/analyze-report`, only when the
municipality has at least one team.

Request:

```json
{
  "issue": {
    "category": "pothole",
    "title": { "en": "Large pothole near the school" },
    "description": null
  },
  "roles": [
    {
      "id": "rol_01jf3k8q2m7x9v4t6r1p0s5n8b",
      "name": { "en": "Roads", "ar": "الطرقات" },
      "description": { "en": "Potholes, road damage, sidewalks" },
      "categories": ["pothole", "road_damage", "sidewalk"]
    }
  ]
}
```

Response: `{ "fieldRoleId": "rol_01jf3k8q2m7x9v4t6r1p0s5n8b" }`, or `{ "fieldRoleId": null }`
when no team fits. An ID that was not in `roles` is ignored.

## `POST /translate`

Called by the translation job for issue titles and descriptions and for team names and
descriptions.

Request: `{ "text": "Large pothole", "from": "en", "to": ["ar", "fr"] }`

Response: `{ "translations": { "ar": "حفرة كبيرة", "fr": "Grand nid-de-poule" } }`

- Leave out a language you could not translate. Never return the source text as a
  "translation".
- The source is always text a person wrote, never an earlier machine translation.
- Translated languages are marked as machine-written; an admin can correct them, and a
  corrected language is never translated over again.

## Optional endpoints

A service may leave any of these out. Answer `404` for one you do not offer: the backend
then does without it, and does not count that as a failure. They take the same headers
as the three above.

| Endpoint             | Without it, the backend                                          |
| -------------------- | ---------------------------------------------------------------- |
| `/match-duplicate`   | Matches duplicates by distance and category alone.               |
| `/verify-resolution` | Records no opinion on the photos of a fix.                       |
| `/suggest-category`  | Suggests a category from keywords.                               |
| `/summarize-digest`  | Sends the weekly digest as figures, without the written summary. |

### `POST /match-duplicate`

Is this new report an issue that is already open? The backend finds the candidates: open
issues of the same municipality close to the report. The service says which one, if any,
shows the same physical problem.

Request:

```json
{
  "report": {
    "category": "pothole",
    "title": { "en": "Large pothole near the school" },
    "sceneDescription": "A deep pothole in the right lane, in front of a school gate.",
    "photoUrls": ["https://api.example.org/v1/media/reports/2026/12/abc.jpg?exp=...&sig=..."]
  },
  "candidates": [
    {
      "issueId": "iss_01jf3k8q2m7x9v4t6r1p0s5n8b",
      "category": "pothole",
      "title": { "en": "Pothole by the school gate" },
      "photoUrls": ["https://api.example.org/v1/media/reports/2026/12/def.jpg?exp=...&sig=..."],
      "distanceMeters": 12.5,
      "ageHours": 30,
      "similarity": null
    }
  ]
}
```

- Three photo links at most per report and per candidate, twenty candidates at most.
- `similarity` is the cosine similarity (-1 to 1) of the report's `embedding` and the
  candidate's stored one, computed by the database. It is null when either has no vector,
  when the vector is not 1024 long, or when two different models made them.

Response: `{ "verdict": "same", "issueId": "iss_01jf3k8q2m7x9v4t6r1p0s5n8b", "confidence": 0.93 }`

- `verdict` is `same`, `unsure` or `different`. `issueId` is null exactly when the
  verdict is `different`. An ID that was not among the candidates is ignored.
- `same` with a confidence of 0.8 or more adds the report to that issue as a +1.
- `unsure`, or `same` below 0.8, makes the report its own issue with a note for the
  manager (`possibleDuplicateOf`), who compares the two and merges them or not.
- `different` makes the report its own issue, even when it is close to an open issue of
  the same category.
- The candidates are at most five open issues within 150 m that were reported in the last
  30 days and have a photo: those of the report's category first, then the nearest of the
  others.
- No answer in time, a failure, or an issue that was not a candidate: the backend falls
  back on its fixed rule (same category within 150 m).
- `unsure` with a confidence of 0 means the photos of `issueId` could not be compared. The
  fixed rule then applies to that issue only; the others count as looked at.
- A report with `instructionsInInput` is never added to another issue, whatever the
  verdict: `same` then only leaves the note for the manager.

### `POST /verify-resolution`

Do the photos taken after the work show the reported problem fixed? An opinion for a
manager to read: the issue stays resolved whatever it says.

Request: `{ "category": "pothole", "title": { "en": "..." }, "beforePhotoUrls": ["..."], "afterPhotoUrls": ["..."] }`

Response: `{ "verdict": "resolved", "confidence": 0.88 }`

`verdict` is one of `resolved`, `partly_resolved`, `not_resolved`, `different_place`,
`cannot_tell`. `cannot_tell` never means "probably fine".

When the backend asks: once for every issue staff resolve, in the background, with up to
three photos of the report and the photos of that fix, not those of an earlier one.
`cannot_tell` with a confidence of 0 means nobody looked, and leaves no entry. Any other
answer goes to the issue's history and shows on the staff issue detail as
`resolutionCheck`. The issue stays resolved whatever the verdict; a manager who disagrees
with the fix reopens it. A `not_resolved` with a confidence of 0.9 or more also marks the
issue `needsReview`, so that it shows where managers look.

When the service cannot be asked for a reason that may pass (no connection, a timeout, 429,
502, 503, 504), the job fails and is run again: eight tries over about two hours. Any other
failure is final: that fix gets no opinion.

### `POST /suggest-category`

Which category is the resident describing, from the text alone, while the report form is
still open? A suggestion only: the category of the issue still comes from
`/analyze-report`, which sees the photos.

Request: `{ "description": "في حفرة كبيرة بالطريق", "locale": "ar" }`

Response: `{ "category": "pothole", "confidence": 0.8 }`, or `"category": null` when the
text does not say enough.

Called by the API, not the worker, behind `POST /v1/reports/category-suggestion`: a
resident is typing, so the API waits 4 seconds at most and then answers from keywords.
One device may ask 20 times a minute.

### `POST /summarize-digest`

A municipality's week, in words. The backend computes every figure and sends it; the
service only writes the sentences, and must not state a number it was not given.

Request: `municipalityId`, `period` (`from` and `to`, both included), `totals`
(`reported`, `resolved`, `open`, `overdue`), `previous` (or null), `medianHoursToResolve`
(or null), `byCategory`, `overdueIssues` (20 at most) and `hotspots` (10 at most). The
exact shape is `summarizeDigestRequestSchema`.

Response: `headline`, `summary` and up to five `highlights`, each a text and the
`refCodes` it speaks of. Every text is an object of language code to text.

## Keeping the two sides in step

There is one copy of every schema: the AI service in this repository imports them from
`packages/shared` and checks each request and answer with them, as the worker does. Its
description, `ai/openapi.json`, is generated from them (`pnpm openapi` in `ai/`).

`packages/shared/src/ai-contract.spec.ts` holds the schemas against that file. The test
fails when the file is older than the schemas: an endpoint missing on either side, a field
the backend sends that the file does not know, a field the backend requires that the file
no longer answers, or different codes (categories, hazards, verdicts). A service written
in another language is held to the same file.

## Testing your service against the backend

1. Run the service from `ai/` (see `ai/.env.example`): `pnpm dev`, which listens on
   `http://localhost:8000`. `AI_PROVIDER=stub` needs no model key.
2. In `backend/.env` set `CIVIC_AI_URL=http://localhost:8000`, `CIVIC_AI_TOKEN` to the
   same value as in `ai/.env` (16 characters or more), and
   `PUBLIC_API_URL=http://localhost:3000`, which must be in the service's
   `PHOTO_ALLOWED_ORIGINS`.
3. Run `pnpm dev` in `backend/` and send a report from Swagger
   (`POST /v1/reports`). The worker log shows each call and any answer it rejected.

In production both run from `docker-compose.prod.yml`; see `docs/deployment.md`.

The contract version goes up only when a change would break an existing service. It is
still 1: every field and endpoint added since the first version is optional.
