# Backend plan

Owner: Maroun, since 30 December 2026 (Mariam until then). Sources: the December 2 backend review decks, the November 25 kickoff and the
December 8 session notes.

## Where the plan changed on December 8

The December 2 decks proposed more than the team then agreed. Where they differ, the
December 8 decisions win, and the code follows them:

| Topic      | December 2 deck                          | December 8 decision (what we build)                                  |
| ---------- | ---------------------------------------- | -------------------------------------------------------------------- |
| Roles      | 5 roles incl. registered resident        | 4 roles: resident, field officer, municipality manager, master admin |
| Photos     | S3-compatible storage, presigned uploads | Folders on the server, paths in the database (since moved to S3)     |
| Staff auth | Session cookies + 2FA                    | JWT (details to agree with Abdelhafiz)                               |
| Limits     | 3 to 20 a day by trust score, 7 signals  | 10 reports a day per resident                                        |
| Duplicates | Possible duplicates shown to staff       | Duplicate adds an upvote to the existing ticket                      |
| Routing    | To a department                          | To a field officer, by AI match on the role description              |
| Scope      | About 90 features in 4 phases            | The core flow first                                                  |

Kept from the decks because nothing replaced them: database per municipality with a main DB,
the queues (nine now), the one error format, the issue status machine, the `CivicAI` contract.

## Done — `backend/architecture-foundation`

- Monorepo: pnpm workspaces, Turborepo, shared TypeScript config, lint, format, CI.
- `apps/api`: NestJS modular monolith with config validation, request IDs, the one error format,
  zod validation, OpenAPI docs, health checks.
- `packages/db`: Drizzle schemas and migrations for the main DB and municipality DBs, PostGIS and
  pgvector enabled, migration runner across all tenant databases, demo seed.
- Multi-tenancy: municipality registry and `TenantDbProvider` (lazy, LRU-capped pools).
- Geo routing: point to municipality with PostGIS, smallest polygon wins.
- `apps/worker`: BullMQ worker with retry policy and a skeleton `report-processing` processor.
- `packages/shared`: roles, issue status machine, error codes, queue names.
- Docker Compose for PostgreSQL + PostGIS + pgvector and Redis.

## Done — `backend/i18n-multilingual`

- Validation errors as codes with params; error and validation code catalogues in `packages/shared`.
- Languages: English, Arabic, French, with further languages addable without a migration.
- Storage convention for multilingual fields; municipality names migrated to it.
- `Translator` port, `completeTranslations` and `applyHumanEdit`.

## Done — `backend/api-docs`

- `ApiDoc` decorator: purpose, when to use, audience, access, validation rules with codes, errors.
- Swagger page with the shared conventions generated from the code's own constants.
- Tests that fail when a route is not fully documented.

## Done — `backend/devices-rate-limit`

- `POST /v1/devices` issues a signed anonymous device ID; no database table, so it does not
  depend on the final schema.
- Global `AccessGuard` enforces the `access` each route declares in its `ApiDoc`: public routes
  pass, resident routes need a valid `X-Device-Id` (`401 INVALID_DEVICE_ID` otherwise), staff
  routes stay closed until `backend/auth-staff`.
- `ReportLimitService`: 10 reports a day per device, counted atomically in Redis, day =
  midnight to midnight Lebanon time. Over the limit: `429 RATE_LIMITED` with `Retry-After`.
- `GET /v1/devices/me/report-quota` so the resident app can show what is left.
- Added later: at most 60 new device IDs an hour per network address (a keyed hash, kept for an
  hour), so a script cannot get around the daily limit by asking for new IDs. A bot check
  (`CHALLENGE_REQUIRED` exists) remains possible if that is not enough: open decision 4.

## Done — `backend/schema-sync`

- Every table, with CHECK constraints on all code columns: accounts, sessions, reports and the
  issue index in the main DB; field roles, staff, issues, media, history and outbox in each
  municipality DB. Design and failure cases: [database.md](database.md).
- `recordIssueChange` and `createIssueFromReport`: the only ways to write an issue, always with
  history and an outbox row in the same transaction.
- Worker: report pipeline against `FakeCivicAI` (classify, deduplicate to an upvote, route to a
  field role), index sync, sweeps for anything missed, daily cleanup.
- Seed: one demo municipality, three field roles, five staff accounts, seven issues.

## Done — `backend/auth-staff`

- `POST /v1/auth/sign-in`, `refresh`, `sign-out`, `GET /v1/auth/me`.
- 15-minute access token (JWT in the `Authorization` header), 30-day refresh token rotated on
  every use, reuse of an old one revokes the session, lockout after 10 failures.
- `AccessGuard` now enforces staff roles too.

## Done — `backend/reports-intake`

- `POST /v1/reports` (multipart, answers 202) and `GET /v1/reports/mine`.
- Photos: at most 3 of up to 8 MB, JPEG/PNG/WebP checked by content, stored on disk, served by
  `GET /v1/media/...` through one-hour signed links.
- The daily limit is now enforced on a real route.

## Done — `backend/staff-dashboard`

- `/v1/staff/issues`: list with filters and cursor paging, detail, status change, resolve with
  a photo, routing and assignment; `/v1/staff/dashboard/summary`.
- `/v1/staff/field-roles` (list, create, change) and `/v1/staff/members`.

## Done — `backend/map-overview`

- `GET /v1/map/issues?bbox=` (public) and `GET /v1/admin/overview` (platform admin), both read
  from the issue index.
- A full-journey test from report to resolution.

## Done — `backend/staff-accounts`

- Platform admin: add a municipality (its database is created and migrated on the spot), set its
  boundary, activate or suspend it, add its manager, and send any account a new setup link.
- Managers: invite field officers and managers, change their role or team, deactivate and
  reactivate them, send a new setup link. A manager cannot demote or deactivate themselves, and a
  municipality always keeps at least one active manager.
- Staff: choose a password from a one-time setup link (7 days for an invite, 24 hours for a
  reset), change their password. Deactivating someone signs them out everywhere at once.
- Every setup link is emailed (Arabic, English and French in one email) and also returned to
  whoever sent it, so a failed email never blocks an invite. Emails go through SMTP
  (`SMTP_*`, Mailpit locally); without `SMTP_HOST` they are only written to the API log. `STAFF_SETUP_URL` sets the dashboard page the
  link opens.
- Tests prove one municipality cannot see or change another's issues, teams or staff: every
  such attempt is a 404, as if the record did not exist.

## Done — `backend/ai-contract`

- The AI service contract (`docs/ai-contract.md`): three HTTP endpoints Maroun's service
  implements, checked against schemas on every answer.
- The worker calls the AI service when `CIVIC_AI_URL` is set, otherwise the built-in stand-in.
  A failing or slow AI never blocks a report.
- Translation job: fills the languages nobody entered for issues and team names, marks them as
  machine-written, never overwrites a person's text, and retries missing languages hourly.

## Done — `backend/s3-storage`

- Photos moved from the server's disk to S3-compatible object storage: RustFS in
  `docker-compose.yml` locally, any S3 provider in production (`S3_*` settings). Only object
  keys are stored; photos are still served through the same signed `/v1/media` links, so the
  API contract and the AI service's downloads are unchanged.
- Uploads still go through the API (no presigned uploads), so photos are checked by content
  before they are stored.

## Done — phase 2: hardening and staff tools

Merged as small pull requests, each one feature:

- Security, reliability and clean-code fixes from a full review of the backend.
- Production images, the setup step and `docs/deployment.md`.
- Staff correct the category and severity the AI chose.
- Staff merge duplicate issues; residents support (+1) an issue; a public page per issue.
- `GET /v1/map/nearby`: open issues around a point, before a report is sent.

## Done — phase 3: the AI service connected

| Branch                          | Delivers                                                                      | State  |
| ------------------------------- | ----------------------------------------------------------------------------- | ------ |
| `backend/viewer-role`           | A read-only staff role, `viewer`                                              | Merged |
| `backend/issue-priority`        | Priority score 0 to 100 per issue, `sort=priority`, the reasons on the detail | Merged |
| `backend/transfer-issue`        | A manager hands an issue to another municipality                              | Merged |
| `backend/ai-contract-additions` | The contract gains the four optional endpoints and the extra analysis fields  | Merged |
| `backend/analysis-extras`       | Hazards, the detected language and prompt-injection flags reach the issue     | Merged |
| `backend/suggest-category`      | `POST /v1/reports/category-suggestion` while the resident types               | Merged |
| `backend/duplicate-by-meaning`  | The AI decides whether a report is an issue already open nearby               | Merged |
| `backend/verify-resolution`     | The AI's opinion on the photos of a fix, for the manager                      | Merged |

Every AI feature is optional by design: with no AI service, or with a feature switched off
there, the backend answers from its fixed rules and nothing fails.

## Done — since phase 3

- Uploaded photos are stored without position, device or owner data.
- The API fits the screens of `frontend/`: a public issue list with search and counts, support that
  can be taken back, "my reports" linked to their issues, search for staff, and status counts for
  the platform admin. [frontend-guide.md](frontend-guide.md) maps each screen to its endpoint and
  lists what still has to be decided together.
- Swagger describes requests as they are sent, so a client can be generated from it.
- `scripts/backup.sh` and `scripts/restore.sh` for a server that runs `docker-compose.prod.yml`:
  [deployment.md](deployment.md#backups). Tried on a real stack: total loss, a damaged backup,
  and replacing newer data.
- Photos are resized to at most 2048 px and get a thumbnail (`thumbnailUrl`); a daily sweep does
  the same for older photos and removes the metadata they still carry.
- An audit log per municipality: who changed what and when, across issues, staff and field
  roles, read by managers at `GET /v1/staff/audit-log`.
- A request ID on every log line, in the API and the worker; requests, errors and queue
  backlog at `GET /v1/metrics`.
- The Swagger page always opens in light mode, whatever the browser's theme; the bulb in its top
  bar still switches to dark.
- `backend/ai-gaps`: the worker sends the job's request ID to the AI service as `X-Request-Id`,
  and an analysis the AI was not sure of (below `AI_REVIEW_BELOW_CONFIDENCE`, 0.5) marks the
  issue `needsReview`.
- `backend/duplicate-embeddings`: the vector the AI returns with an analysis is stored with the
  issue (`issue.embedding`, pgvector, 1024 values, with the model that made it), and the
  duplicate check sends the cosine `similarity` of a new report to each open issue near it.
  Without a vector, or without AI, `similarity` is null and nothing else changes.
- `backend/smtp-email`: emails are really sent, through any SMTP server (`SMTP_HOST`,
  `SMTP_PORT`, `SMTP_USER`, `SMTP_PASSWORD`, `SMTP_SECURE`, `MAIL_FROM`); Mailpit in
  `docker-compose.yml` catches them locally at http://localhost:8025. The mailer moved to
  `packages/mail` (`@nit/mail`), so the worker can send email too.

## Done — `backend/issue-follow`

- Residents follow an open issue by email (`POST /v1/issues/{issueId}/followers`, 20 requests a
  day per device) and end it from a link (`POST /v1/followers/unsubscribe`). Each status change
  they can see is a row in the municipality's outbox, then a job on the `notifications` queue,
  then one email per follower in their language. Addresses stay in the main database, are never
  logged or returned, and go when the issue is closed: [database.md](database.md#followers).
- Added since: `followEmail` with `POST /v1/reports`, and the followers of a merged duplicate
  move to the issue it was merged into (`backend/fix-merge-followers`: the last email links to it).
- Added in `backend/follow-confirm`: a confirmation email before the first update, behind
  `FOLLOW_CONFIRM_URL` (empty until the resident app has the page).

## Done — `backend/weekly-digest`

- Every Monday at 08:00 (Asia/Beirut) the worker stores each active municipality's week (the
  figures `/summarize-digest` takes, plus urgent issues, top categories and the oldest open
  issue) and emails it to the active managers in Arabic, English and French. The AI service
  words the summary when it is configured and answers; otherwise the worker does.
  `GET /v1/staff/digests` returns the latest ones. On demand:
  [getting-started.md](getting-started.md#85-make-a-weekly-digest-now).
- Left out then, done since: the AI's `headline` and `highlights` are stored, a digest email
  that fails is tried again, and `hotspots` come from the municipality's areas. Still left
  out: the template summary does not name categories.

## Done — `backend/still-there`

- Residents answer "is it still there?" on an old open issue
  (`POST /v1/issues/{issueId}/still-there`, one answer per device and issue in 7 days). The
  public and the staff issue details carry `stillThere` (due, yes, no, last answer). Three
  "no" answers mark the issue `needsReview`. Followers of due issues are asked by email on
  Mondays, at most once in 14 days per issue: [database.md](database.md#is-it-still-there).
- Left out: the lists and the map do not say which issues are due, and an email of the
  weekly round that fails is not sent again.

## Done — `backend/areas`, `backend/areas-issues`, `backend/areas-hotspots`

- Managers name the parts of their municipality and draw them (`/v1/staff/areas`). Anyone
  reads them (`GET /v1/municipalities/{municipalityId}/areas`), the public list takes
  `areaId` for a feed per neighbourhood, staff filter by it, and issues carry `areaId`. The
  weekly digest names the areas with the most new reports: [database.md](database.md#areas).
- Left out: no count of issues per area (the public statistics take no `areaId`), the map
  endpoint takes no `areaId` (it goes by the visible box), an area is not checked against
  the municipality's boundary, and area names are not machine-translated.

## Done — `backend/unassigned-reports`

- A report from a place no municipality covers no longer waits forever. Every two minutes the
  worker hands the unassigned reports to the active municipality whose outline now covers
  their place, and they are processed like new ones.
- The platform admin lists the waiting reports (`GET /v1/admin/reports/unassigned`): place,
  time and the nearest outline with its distance. Until now there was only their number.
- Left out: rule 3 of the routing (the nearest municipality within 2 km) is still not built,
  and a report is not handed over to a municipality that is not active.

## Done — `backend/boundary-import`

- `pnpm db:boundary <id or slug> <file.geojson>` checks the outline in a GeoJSON file for a
  municipality (area, validity, the unassigned reports inside it) and stores it with
  `--write`: [architecture.md](architecture.md#an-outline-from-a-file--built).
- Left out: the real files. Which source the outlines come from is still an open decision,
  and the command does not warn when an outline overlaps another municipality's.

## Next, in order

Each line is one branch and one pull request.

| #   | Branch                       | Delivers                                                          | Needs from          |
| --- | ---------------------------- | ----------------------------------------------------------------- | ------------------- |
| 1   | `backend/push-notifications` | The same status and "still there?" messages as push notifications | Team: push provider |

The endpoints were built ahead of the final frontend, with Swagger as the contract. They now
fit the first screens; the open differences are in [frontend-guide.md](frontend-guide.md).

## Open decisions

| #   | Question                                                                                                                                                                                                                                                                                                                                         | Blocks       | Who                |
| --- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | ------------ | ------------------ |
| 1   | Is database per municipality still wanted for the pilot? It is built and working, but it is the most expensive decision to keep.                                                                                                                                                                                                                 | Nothing yet  | All                |
| 2   | Which dataset has real municipality polygons?                                                                                                                                                                                                                                                                                                    | Real routing | Mariam, Maroun     |
| 3   | Built with the token in the Authorization header and a 30-day refresh. Keep that, or move to httpOnly cookies? 2FA for staff?                                                                                                                                                                                                                    | Nothing yet  | Mariam, Abdelhafiz |
| 4   | Is the limit on new device IDs (60 an hour per address) enough, or is a bot check needed too?                                                                                                                                                                                                                                                    | Nothing yet  | All                |
| 5   | Closed: public once something vouches for it. An issue whose analysis failed, whose report gave the AI orders, or in which the AI saw no civic issue is held back until a staff member acts on it or a later analysis clears it. One the AI was only unsure about is public and flagged. See "What residents see" in [database.md](database.md). | Nothing      | Maroun             |
| 6   | Closed: the embedding size is 1024, from the AI service's default (`EMBEDDING_DIMENSIONS`). A vector of another size is not stored.                                                                                                                                                                                                              | Nothing      | Maroun             |
| 7   | Closed: the AI service asks OpenRouter directly, with a model and an embedding model named in its own settings. It limits its own spending by the day (`AI_DAILY_BUDGET_USD`), not by the report, and answers 429 once that is spent; the worker then tries again later.                                                                         | Nothing      | Maroun             |
| 8   | Hosting provider and region                                                                                                                                                                                                                                                                                                                      | Deployment   | All                |

## Notes for whoever works in this code

- **Adding a table:** edit `packages/db/src/main/schema.ts` or `municipality/schema.ts`, run
  `pnpm db:generate`, review the SQL, then `pnpm db:migrate`.
- **PostGIS columns:** drizzle-kit wraps custom types in quotes
  (`"geography(MultiPolygon,4326)"`), which PostgreSQL rejects. Remove the quotes in the generated
  SQL before committing.
- **Adding a module:** copy the shape of `apps/api/src/modules/geo` and register it in
  `app.module.ts`.
- **Adding an error code:** add it to `packages/shared/src/errors.ts`; the frontend gets it too.
