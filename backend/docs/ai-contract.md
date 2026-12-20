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
- Answer `200` with the response body below. Answer any non-2xx status when you could
  not do the work. Answer within 20 seconds.

## What happens when the AI fails

The backend never waits on the AI to accept a report, and never loses one:

| Failure                                                            | What the backend does                                                                                        |
| ------------------------------------------------------------------ | ------------------------------------------------------------------------------------------------------------ |
| `/analyze-report` fails, times out or answers outside the contract | The issue is still created, with category `other` and `needsReview: true`, so staff see it.                  |
| `/match-field-role` fails                                          | The issue is created unassigned; the manager assigns it.                                                     |
| `/translate` fails, or leaves a language out                       | That language stays missing and is retried by the hourly sweep. Readers see the fallback language meanwhile. |

## `POST /analyze-report`

What is in this report? Called once per new report.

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
  The report is then rejected and never shown publicly.
- `category` is one of: `pothole`, `road_damage`, `streetlight`, `garbage`, `water_leak`,
  `sewage`, `sidewalk`, `traffic_sign`, `fallen_tree`, `graffiti`, `stray_animals`, `other`.
- `severity` is one of: `low`, `medium`, `high`, `critical`.
- `title` and `description` are objects of language code to text. Give every language
  you can; the backend fills the rest through `/translate`.
- `confidence` is 0 to 1. It is kept in the issue history, for staff and for tuning the model.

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

The contract version goes up only when a change would break an existing service.
