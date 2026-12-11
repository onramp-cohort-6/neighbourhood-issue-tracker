# Backend plan

Owner: Mariam. Sources: the December 2 backend review decks, the November 25 kickoff and the
December 8 session notes.

## Where the plan changed on December 8

The December 2 decks proposed more than the team then agreed. Where they differ, the
December 8 decisions win, and the code follows them:

| Topic      | December 2 deck                          | December 8 decision (what we build)                                  |
| ---------- | ---------------------------------------- | -------------------------------------------------------------------- |
| Roles      | 5 roles incl. registered resident        | 4 roles: resident, field officer, municipality manager, master admin |
| Photos     | S3-compatible storage, presigned uploads | Folders on the server, paths in the database                         |
| Staff auth | Session cookies + 2FA                    | JWT (details to agree with Abdelhafiz)                               |
| Limits     | 3 to 20 a day by trust score, 7 signals  | 10 reports a day per resident                                        |
| Duplicates | Possible duplicates shown to staff       | Duplicate adds an upvote to the existing ticket                      |
| Routing    | To a department                          | To a field officer, by AI match on the role description              |
| Scope      | About 90 features in 4 phases            | The core flow first                                                  |

Kept from the decks because nothing replaced them: database per municipality with a main DB,
the eight queues, the one error format, the issue status machine, the `CivicAI` contract.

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
- Not yet enforced on a real route: `backend/reports-intake` calls `consume()` when it lands.
- **Known gap (open decision 4):** anyone can ask for a new device ID, so the limit stops
  honest use and casual repeats, not a determined script. Closing it needs the team's choice:
  hashed IP, a bot check on `POST /v1/devices` (`CHALLENGE_REQUIRED` already exists), or both.

## Next, in order

Each line is one branch and one pull request.

| #   | Branch                                  | Delivers                                                                                                               | Needs from                             |
| --- | --------------------------------------- | ---------------------------------------------------------------------------------------------------------------------- | -------------------------------------- |
| 1   | `backend/schema-issues`                 | Issue, media, event, upvote, department/role, staff tables in the municipality DB; devices and accounts in the main DB | Abdelhafiz: final schema               |
| 2   | `backend/auth-staff`                    | Staff login, JWT access + refresh, auth guard, roles guard, tenant guard, invite flow                                  | Abdelhafiz: token and permission model |
| 3   | ~~`backend/devices-rate-limit`~~ (done) | Device ID issue and check, 10 a day counter in Redis, `RATE_LIMITED` with `Retry-After`                                |                                        |
| 4   | `backend/reports-intake`                | Photo upload to disk (type and size checked), `POST /v1/reports` answering 202, private link to own reports            | Abdelhafiz: request payload            |
| 5   | `backend/report-pipeline`               | Worker pipeline against a fake `CivicAI`: validate, classify, route, dedup to upvote, save                             | Maroun: `CivicAI` interface and fake   |
| 6   | `backend/staff-issues`                  | Field officer queue, status changes with version check, resolve with after photo, reassign                             |                                        |
| 7   | `backend/manager-admin`                 | Manage field officers and roles, municipality onboarding, master admin overview                                        |                                        |
| 8   | `backend/outbox-index-sync`             | Outbox table and relay, issue index in the main DB, public map endpoint                                                |                                        |
| 9   | `backend/notifications-digest`          | Email on status change, weekly digest per municipality                                                                 | Maroun: digest text                    |
| 10  | `backend/tenant-leak-tests`             | CI test calling every staff route with another municipality's token                                                    |                                        |

Steps 1 and 2 unblock the frontend. Step 5 is where the three parts meet, so the `CivicAI`
interface should be agreed before step 4 is finished.

## Open decisions

| #   | Question                                                                                                                         | Blocks              | Who                |
| --- | -------------------------------------------------------------------------------------------------------------------------------- | ------------------- | ------------------ |
| 1   | Is database per municipality still wanted for the pilot? It is built and working, but it is the most expensive decision to keep. | Nothing yet         | All                |
| 2   | Which dataset has real municipality polygons?                                                                                    | Real routing        | Mariam, Maroun     |
| 3   | JWT in httpOnly cookies or in the Authorization header? Refresh lifetime? 2FA for staff?                                         | Step 2              | Mariam, Abdelhafiz |
| 4   | How is a resident identified for the 10 a day limit: device ID alone, or device ID plus hashed IP?                               | Hardening of step 3 | All                |
| 5   | Are reports public before AI validation, or only after?                                                                          | Step 8              | All                |
| 6   | Embedding size for duplicate detection (fixes the pgvector column)                                                               | Step 1              | Maroun             |
| 7   | LLM provider and budget per report                                                                                               | Step 5              | Maroun             |
| 8   | Hosting provider and region                                                                                                      | Deployment          | All                |

## Notes for whoever works in this code

- **Adding a table:** edit `packages/db/src/main/schema.ts` or `municipality/schema.ts`, run
  `pnpm db:generate`, review the SQL, then `pnpm db:migrate`.
- **PostGIS columns:** drizzle-kit wraps custom types in quotes
  (`"geography(MultiPolygon,4326)"`), which PostgreSQL rejects. Remove the quotes in the generated
  SQL before committing.
- **Adding a module:** copy the shape of `apps/api/src/modules/geo` and register it in
  `app.module.ts`.
- **Adding an error code:** add it to `packages/shared/src/errors.ts`; the frontend gets it too.
