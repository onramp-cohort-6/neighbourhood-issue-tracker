# Backend architecture

This is the architecture agreed in the December 2 backend review and the December 8 session,
written down next to the code that implements it. Sections marked **Built** exist in this
repo; sections marked **Planned** are the agreed design for work that has not started.

## The system in one picture

```mermaid
flowchart LR
  resident[Resident app<br/>anonymous, device ID] --> api
  staff[Staff dashboard<br/>JWT login] --> api

  subgraph backend[One codebase, two processes]
    api[apps/api<br/>NestJS REST /v1]
    worker[apps/worker<br/>BullMQ processors]
  end

  api -- enqueue --> redis[(Redis<br/>queues, counters, cache)]
  redis -- jobs --> worker
  worker --> ai[AI service, ai/<br/>its own process, over HTTP]
  api -. category suggestion .-> ai

  api --> main[(Main DB<br/>registry, boundaries,<br/>devices, issue index)]
  worker --> main
  api --> mun[(Municipality DBs<br/>one per municipality:<br/>issues, staff, audit)]
  worker --> mun
  api --> s3[(Object storage<br/>S3-compatible, RustFS locally<br/>photos)]
```

A resident submits a report and gets an answer in under a second. Everything slow (AI
classification, duplicate detection, email) runs afterwards in the worker.

## Decisions

| Decision               | Choice                                            | Why                                                                                                |
| ---------------------- | ------------------------------------------------- | -------------------------------------------------------------------------------------------------- |
| Shape                  | Modular monolith (NestJS)                         | Three developers; microservices would cost more in deploys and contracts than they return          |
| Language               | TypeScript everywhere                             | One stack for frontend, backend and AI. The AI service calls its model provider over HTTP itself   |
| Database               | PostgreSQL + PostGIS (+ pgvector)                 | Point-in-polygon routing, nearby-duplicate search, embeddings                                      |
| Tenancy                | One main DB + one database per municipality       | Strong isolation; a municipality can be backed up, moved or hosted alone                           |
| DB access              | Drizzle ORM                                       | Typed SQL, and a connection can be chosen per request, which database-per-tenant needs             |
| Background work        | BullMQ on Redis, in a separate worker process     | Keeps the API fast; AI failures never block a report                                               |
| Caching, rate limits   | Redis                                             | Shared across API instances                                                                        |
| Photos                 | S3-compatible bucket, object keys in the database | Shared by every API instance; RustFS locally, any S3 provider in production, behind `PhotoStorage` |
| Staff auth             | JWT (Dec 8); to be detailed with Abdelhafiz       | See [backend-plan.md](backend-plan.md)                                                             |
| Residents              | Anonymous, device ID, 10 reports a day            | No barrier to reporting; protects the reporter                                                     |
| Languages              | English, Arabic and French stored side by side    | AI translates; staff can correct, one language at a time                                           |
| Monorepo               | pnpm workspaces + Turborepo                       | Shared types between apps; each package is a future service boundary                               |
| Module system, tooling | ESM, Vitest, oxlint                               | The NestJS 12 defaults                                                                             |

## Code layout — Built

```
apps/api/src/
  main.ts                 bootstrap + OpenAPI
  app.setup.ts            HTTP pipeline (prefix, request ID, Helmet, CORS, error filter)
  config/                 environment schema (zod), validated at startup
  common/
    auth/                 AccessGuard (global), access tokens, device IDs, @CurrentStaff
    docs/                 ApiDoc decorator and the generated Swagger page
    errors/               AppError + mapping of any error to the one error format
    filters/              AllExceptionsFilter
    middleware/           request ID
    pagination/           cursor pages shared by every list route
    pipes/                ZodValidationPipe
    tenancy/              TenantDb: a staff request's municipality database, from the token
    upload/               PhotoUploadInterceptor + PhotoFilesPipe (limits, type by content)
  infra/                  adapters to the outside world
    database/             MAIN_DB + TenantDbProvider
    redis/                shared Redis connection, FixedWindowCounter
    queue/                JobQueue: typed, payload-checked enqueueing
    storage/              PhotoStorage (S3 bucket) + MediaUrlSigner (expiring links)
    mail/                 MailModule: the Mailer from packages/mail (SMTP, or the log)
  modules/                one folder per feature
    health/  tenants/  geo/  devices/  auth/  reports/  media/
    team/  areas/  issues/  overview/  audit/  digests/
    support/  followers/  still-there/   what a resident does on an issue
    accounts/             staff accounts: invites, setup links, role and active changes
    admin/                platform admin: municipalities and their first manager

apps/worker/src/
  jobs/                   JobProcessor base class (payload check), job schedules
  processors/             one file per queue: report-processing, media, index-sync,
                          translation, notifications, digest, resolution-check (the
                          verification queue), priority (the sla queue), cleanup
  municipalities/         the active municipalities, and running a sweep on each one alone
  media/                  PhotoBucket, PhotoProcessingService (resize, thumbnails),
                          OrphanPhotosService: deletes photos no report or issue points to
  reports/                ReportPipeline: classify, deduplicate, route, save; and the
                          service that asks the AI again about issues it could not analyse
  translation/            TranslationService: fills the languages nobody entered
  notifications/          the emails to followers, in three languages
  digest/                 the weekly digest of a municipality
  resolution/             the AI's opinion on the photos of a fix
  ai/                     HttpCivicAI (the AI service) and the FakeCivicAI / FakeTranslator
                          stand-ins used when CIVIC_AI_URL is not set

packages/shared/src/      roles, issue status machine, error codes, queues and job payloads,
                          IDs, pagination, zod schemas of every request and response
packages/db/src/
  main/schema.ts          main DB tables
  municipality/schema.ts  tables every municipality DB has
  tenant-db-provider.ts   municipality ID -> that municipality's database
  issues/issue-writes.ts  the only way to create or change an issue (history + outbox)
  sync/index-sync.ts      copies issue changes into the main DB's issue index
  localized.ts            multilingual columns <-> { en, ar, fr, ... } (localizedFrom/Set)
  ids.ts, keyset.ts, password.ts, columns.ts   shared building blocks
  migrate.ts, cli/        migration runner and seed
```

Tables, constraints, the sync between the databases and what happens on each failure are in
[database.md](database.md).

### Rules every module follows

Every request passes through the same layers, and each layer has one job:

```
middleware -> guard -> pipe -> controller -> service -> repository
request ID    auth,    zod     HTTP only     rules,     SQL only
              role,                          events
              tenant
```

1. **Controllers hold no logic.** They map a request to one service call.
2. **Services never see HTTP.** They throw `AppError('NOT_FOUND', ...)`, not HTTP exceptions.
3. **Only repositories write SQL.**
4. **Modules talk through exported services**, never by reaching into another module's repository.
5. **The municipality ID comes from the guard or the geo router, never from a request body.**
   The one exception is the platform admin's routes, which name a municipality in the URL:
   that role is not tied to any municipality.
6. **The backend stores codes, not text.** History entries the system writes carry a reason
   code (`ISSUE_EVENT_REASONS`), never a sentence; only what a person typed is stored as text.
7. **Dependencies are injected by explicit token** (`@Inject(GeoService)`), so injection does not
   depend on compiler-emitted metadata.

A module looks like this (`modules/geo` is the reference):

```
geo.module.ts        wiring; exports the service
geo.controller.ts    routes
geo.service.ts       rules
geo.repository.ts    queries
```

## Multi-tenancy — Built

```mermaid
flowchart LR
  req[Request] --> guard[Guard or geo router<br/>gives municipality ID]
  guard --> provider[TenantDbProvider]
  provider -- 1. read db_ref --> main[(Main DB<br/>municipality table)]
  provider -- 2. open or reuse pool --> munA[(nit_mun_demo)]
  provider -.-> munB[(nit_mun_...)]
```

- The **main DB** holds the `municipality` registry: id, names (AR/EN), status, boundary
  (PostGIS `geography`) and `db_ref`, which says where that municipality's database lives.
- `db_ref` stores host, port, database, user and the **name** of the secret holding the
  password. The password itself is never in the database.
- `TenantDbProvider.forMunicipality(id)` returns a typed connection to that municipality's
  database. Pools open on first use, are capped by an LRU (50 by default) and drop idle
  connections, so a quiet municipality costs nothing.
- An unknown municipality, or one not in an allowed status, throws `TenantNotFoundError`, which
  the API returns as 404. Residents reach `active` municipalities only; staff also reach
  `onboarding` ones, so a manager can set up the team before launch. Statuses are cached for 30
  seconds, so suspending a municipality locks it within that time.
- **Onboarding** (`provisionMunicipality` in `@nit/db`, used by the admin API and the seed):
  create the database, register it as `onboarding`, migrate it, then the admin adds the manager,
  sets the boundary and activates it. Every step is safe to repeat.
- **Isolation is tested**, for the routes named here and no others:
  `tenant-isolation.e2e-spec.ts` calls the staff routes for issues (list, one issue, status,
  assignment, the dashboard summary), teams and members with another municipality's IDs. A
  list answers with the caller's own rows only; a route that names a record answers 404.
  Merging, transferring, resolving, the classification and text corrections, the audit log
  and the digests are not in that test.
- Locally all municipality databases live on the one Docker server. Moving a municipality to
  its own server later is a change to its `db_ref` row, not to code.
- Migrations: `pnpm db:migrate` migrates the main DB, then each municipality DB in turn. Each
  database records its own version.

**Not shared between tenants, ever:** a municipality's issues, staff roles and audit log stay in
its own database. **Never visible to staff:** resident device data, which stays in the main DB.

## Geo routing — Built (rules 1, 2, 4 and 5), Planned (3)

`GET /v1/geo/resolve?lat=&lng=` answers "which municipality handles this point?".

1. One municipality's boundary covers the point: route there. **Built**
2. Several overlap (common in Lebanon): the smallest polygon wins. **Built**
3. None, but one within 2 km in the same kaza: nearest, flagged "boundary uncertain". Planned
4. No municipality covers the point: the report is stored as `unassigned` in the main DB and
   not processed. **Built**
5. An outline covers the point later (a municipality is activated, or its outline is
   corrected): within a few minutes the worker's sweep hands the report to that municipality
   and it is processed like a new one; its tries are spaced from that moment. **Built**

The platform admin reads the waiting reports with `GET /v1/admin/reports/unassigned`: where
each one is and which outline is nearest, and nothing the resident wrote or photographed.

The query uses `ST_Covers` on a GIST-indexed `geography(MultiPolygon, 4326)` column.

> The seeded boundary is a placeholder rectangle. Which source the real municipal polygons
> come from is still an open question (open-admin-data, HDX and OpenStreetMap are the
> candidates). The command that loads one is built.

### An outline from a file — Built

`pnpm db:boundary <id or slug> <file.geojson>` reads a GeoJSON file (a Polygon, a
MultiPolygon, a Feature or a FeatureCollection) and says what the outline would do: its
area, whether it is valid, and how many unassigned reports lie inside it. It stores nothing
until it is run again with `--write`.

```bash
pnpm db:boundary jounieh lebanon-municipalities.geojson --where "NAME_EN=Jounieh"
pnpm db:boundary jounieh lebanon-municipalities.geojson --where "NAME_EN=Jounieh" --write
```

- A file that holds several municipalities is refused until `--where PROPERTY=value` chooses
  the features; the command lists the property names. The value is compared without regard
  to case. Several matching features are joined into one outline, as separate parts: parts
  that share a border are refused, so merge them in a GIS tool first.
- Altitudes are dropped. An outline that crosses itself, or has more than 20 000 points, is
  refused, as it is by the admin API.
- Storing an outline replaces the one the municipality has. Reports that waited inside it are
  handed over by the worker's next sweep (rule 5), if the municipality is active.
- The command does not compare the outline with those of other municipalities. Where two
  overlap, rule 2 decides.
- In production there is no pnpm script: `node packages/db/dist/cli/boundary.js` with the
  same arguments and the same settings as the API.
- Before `--write` on a real municipality, write down where the file came from, its licence
  and its date, and who compared the area and the shape with the municipality's real extent.
  A wrong outline sends residents' reports to the wrong town hall without any error.

## API conventions — Built

- Base path `/v1`, JSON only, OpenAPI at `/v1/docs`.
- camelCase fields, string IDs with a type prefix (`mun_demo`), times in ISO 8601 UTC.
- Every response carries `X-Request-Id`.
- Lists return `{ items, nextCursor }` (cursor pagination, no OFFSET).
- **One error format:**

```json
{
  "error": {
    "code": "VALIDATION_FAILED",
    "message": "Request validation failed",
    "details": { "fields": [{ "path": "lat", "message": "..." }] },
    "requestId": "req_8f2a41c09d3b7e65"
  }
}
```

| HTTP | Code                 | Frontend does                 |
| ---- | -------------------- | ----------------------------- |
| 400  | `VALIDATION_FAILED`  | Highlight fields in `details` |
| 401  | `UNAUTHENTICATED`    | Refresh, else sign in         |
| 403  | `FORBIDDEN`          | Hide the action               |
| 404  | `NOT_FOUND`          | Show not found                |
| 409  | `VERSION_CONFLICT`   | Reload the item               |
| 413  | `FILE_TOO_LARGE`     | Photo limit message           |
| 422  | `INVALID_TRANSITION` | Reload allowed moves          |
| 429  | `RATE_LIMITED`       | Wait for `Retry-After`        |
| 5xx  | `INTERNAL`           | Retry once, show `requestId`  |

The codes live in `packages/shared/src/errors.ts`. Unexpected errors are logged with their
request ID and returned as a generic `INTERNAL`, so internals never leak.

## Languages — Built

English, Arabic and French, with room for more. The backend returns codes instead of display
text, and multilingual content is stored per language (`<field>_en`, `<field>_ar`, `<field>_fr`,
plus a JSON column for further languages). A translation model fills in the languages nobody
entered. Full rules: [backend-conventions.md](backend-conventions.md).

## Roles — Built

Defined in `packages/shared/src/roles.ts`:

| Role                   | Signs in with  | Can                                                      |
| ---------------------- | -------------- | -------------------------------------------------------- |
| `resident`             | Device ID only | Report, see own reports through a private link; 10 a day |
| `field_officer`        | Account        | See tickets routed to their role; resolve with a photo   |
| `municipality_manager` | Account        | Manage field officers and roles; weekly reports          |
| `viewer`               | Account        | Read every issue of their municipality; change nothing   |
| `master_admin`         | Account        | Everything, across municipalities                        |

Enforcement is one global guard. Every route declares its access in its `ApiDoc` (`public`,
`device`, or a list of staff roles); `AccessGuard` checks the device ID or the staff access
token against it, so the access shown in Swagger is the access enforced. A staff request reaches
its municipality's database only through `TenantDb`, which takes the municipality from the
verified token and never from the request.

- **Sign-in:** email and password (scrypt). The answer is a 15-minute access token (JWT) and a
  30-day refresh token that is replaced on every use; using an old one again revokes the
  session. Ten failed sign-ins for an email in 15 minutes lock it out.
- **Field officers** see the issues routed to their field role or assigned to them. Anything
  else answers `NOT_FOUND`, so the existence of an issue never leaks.
- **Managers only:** reject, close as duplicate, route and assign, manage field roles.

## Issue lifecycle — Built

`packages/shared/src/issue-status.ts` is the single definition used by API, worker and dashboard.

```mermaid
stateDiagram-v2
  [*] --> reported
  reported --> acknowledged
  reported --> rejected: invalid (AI)
  reported --> duplicate: merged, upvote added
  acknowledged --> in_progress
  acknowledged --> duplicate
  acknowledged --> cant_fix
  in_progress --> resolved: note + after photo
  in_progress --> cant_fix
  resolved --> in_progress: reopen within 7 days
```

Every change by staff carries the `version` they last read; a stale one gets `VERSION_CONFLICT`
instead of overwriting someone else's work. Each change writes its history entry and an outbox
row in the same transaction (`recordIssueChange`).

## Report flow — Built

```mermaid
sequenceDiagram
  participant R as Resident app
  participant A as API
  participant Q as Redis queue
  participant W as Worker
  participant AI as AI service
  participant M as Main DB
  participant T as Municipality DB
  participant S as Object storage

  R->>A: POST /v1/reports (photo, text, location)
  A->>A: rate limit (10/day), check photos by content
  A->>S: save photos to the bucket
  A->>M: route by boundary (PostGIS), store report with the photo keys
  A->>Q: enqueue report-processing {reportId}
  A-->>R: 202 Accepted {reportId, refCode}
  Q->>W: job
  W->>AI: validate + classify
  AI-->>W: category, severity, title by language
  W->>T: duplicate nearby? upvote : insert issue + event + outbox
  W->>M: mark report routed
  W->>M: index-sync copies the change to the issue index
```

- **Nothing is lost if Redis is down.** The report is already stored; a sweep in the worker
  re-queues reports that were never processed.
- **A report outside every municipality** goes straight to the unassigned pool, and leaves it
  when an active outline covers its place.
- **The AI is a separate HTTP service** (contract: `docs/ai-contract.md`). The worker calls it
  when `CIVIC_AI_URL` is set; otherwise a built-in stand-in classifies by keywords and translates
  nothing. Photos reach the AI as signed links that expire after an hour.
- **Photos live in a bucket, keys in the database.** The API never hands out bucket URLs:
  `/v1/media/<key>?exp&sig` checks the signature, then streams the object from the bucket. If
  the report or the resolution cannot be saved, its photos are deleted again.

- **AI contract.** The worker calls AI through two interfaces (`CivicAI`, `Translator`); the HTTP
  client behind them checks every answer against the schemas in `ai-contract.ts` and never throws.
  Maroun owns prompts and models; the backend owns database access, retries and logging.
- **AI never blocks a report.** A failure that may pass (no connection, a timeout, a busy
  service) is tried again by the job, three times in all. After that the issue is created
  anyway, marked `needsReview` and held back from residents until a staff member has acted on
  it; an hourly sweep asks the AI again about such issues for seven days. The same holds for a
  report that gives the AI orders or in which it sees no civic issue: staff see it, residents
  do not, until a person has looked.
- **Duplicates.** PostGIS finds open issues within ~150 m from the last 30 days. The AI then
  says whether the report is one of them, with the similarity of their vectors as one of its
  inputs; when it is not asked or does not answer, the same category within that distance
  decides. A duplicate adds an upvote to the existing issue instead of creating a new one.
  Its photos are kept with that issue (12 report photos at most). A report sent with
  `separate=true` (the resident saw the issues nearby and said this is another one) is never
  merged: it becomes its own issue, flagged for review with the nearby one as a suggestion.
- **Following from the report form.** `followEmail` on a report makes its sender a follower of
  the ticket the report becomes, a merged one included. The address stays on the report only
  until it is processed, and is dropped when the report is rejected. When staff merge two
  tickets, the followers of the closed one are told and move to the one that stays open.
- **Branding.** Each municipality has a colour and a logo (`theme_color`, `logo_path` on
  `municipality`), set by its manager; the platform has its own in the one-row table
  `platform_setting`, set by the platform admin. Both live in the main database because they
  are shown before anyone signs in. Only one colour is stored: the apps derive the shades and
  choose readable text, so any colour is accepted. Logos sit in the photo bucket under
  `branding/`, one folder per owner (`branding/mun_demo/`, `branding/platform/`), so the logo of
  a municipality is found without asking the database; the database keeps the key of the current
  one. The folder is served and backed up like photos but is not one of `PHOTO_FOLDERS`, so the
  worker makes no thumbnails for logos and never sweeps them as unused.
- **Routing to a field officer.** The AI matches the classified issue against the municipality's
  role descriptions; staff can reassign.

### Background queues

Names are fixed in `packages/shared/src/queues.ts`, and the payload of each queue is a zod
schema in `jobs.ts`, checked when a job is added and again when it runs. All nine run.

| Queue               | Does                                                                                 | Trigger                                     |
| ------------------- | ------------------------------------------------------------------------------------ | ------------------------------------------- |
| `report-processing` | Validate, classify, route, dedup, score, save                                        | Each new report                             |
| `media`             | Resize, strip metadata, thumbnails                                                   | Each upload, daily sweep                    |
| `index-sync`        | Copy issue changes into the main DB's issue index                                    | Each issue change                           |
| `notifications`     | Emails to followers: a status change, the weekly "still there?", a follow to confirm | Status changes, Mondays 09:00, a new follow |
| `sla`               | Refresh priority scores                                                              | Hourly                                      |
| `digest`            | Weekly summary per municipality, emailed to its managers                             | Mondays 08:00                               |
| `verification`      | The AI's opinion on the photos of a fix                                              | Each resolved issue                         |
| `translation`       | Fill languages nobody entered (issues, teams)                                        | New issue, team change, hourly sweep        |
| `cleanup`           | Old outbox rows, dead sessions, orphaned photos, data past its retention             | Daily                                       |

Jobs retry 3 times with exponential backoff, then stay in the failed set for review. Three
kinds wait longer, because what they need is away for minutes and not seconds: an email to a
follower and the AI's opinion on a fix (8 tries over about two hours), and the digest of a
municipality the weekly run could not finish (6 tries over about two and a half hours). A
report has its own rule: [database.md](database.md).

### Rules that keep a later split possible

- **Idempotent jobs:** every job can safely run twice.
- **Transactional outbox:** an issue change, its history entry and its outbox row are written in
  one transaction; `index-sync` copies outbox rows to the main index, and a 30-second sweep
  catches anything missed. No lost or phantom changes.
- **No cross-database transactions:** moving an issue between databases is copy, verify, switch
  the index, delete.

## Production — Built

One `Dockerfile` builds the API and worker images (`--build-arg APP=api|worker`): compiled
code and production dependencies only, as a non-root user. Before each release a setup step
runs the migrations and creates the photo bucket; `docker-compose.prod.yml` runs the whole
backend on one server. How to deploy, the settings and the health checks are in
[deployment.md](deployment.md).

## Testing — Built

| Layer      | Where                         | Needs Docker | Covers                                           |
| ---------- | ----------------------------- | ------------ | ------------------------------------------------ |
| Unit       | `*.spec.ts` beside the code   | No           | Pure rules: status machine, error mapping, pipes |
| End-to-end | `apps/api/test/*.e2e-spec.ts` | Yes          | Real HTTP, real PostGIS, real tenant database    |
| End-to-end | `apps/worker/test/`           | Yes          | Report pipeline, duplicates, index sync          |

`journey.e2e-spec.ts` follows one report across everything: sent by a resident, classified and
routed, worked on and resolved by staff, then seen as resolved by the resident and on the map.

`tenant-isolation.e2e-spec.ts` onboards a second municipality and calls the staff routes for
issues, teams and members with its manager's token and the demo municipality's IDs: a list
shows none of the demo rows, and every route that names one answers 404.

## Local infrastructure — Built

`docker-compose.yml` runs PostgreSQL 17 with PostGIS and pgvector (port 5433), Redis 7
(port 6380) and RustFS, S3-compatible object storage for photos (S3 API on 9000, console on
9001, both on 127.0.0.1 only). The API and worker run on the host with `pnpm dev`. The
non-default ports avoid clashing with a PostgreSQL or Redis already installed on your machine.

Outside production the API creates its bucket (`S3_BUCKET`) on start, giving up after five
seconds; if storage is down it still starts and logs a warning, and only photo uploads and
downloads fail. In production the setup step creates it (`pnpm db:bucket`, or
`create-bucket.js` in the images); see [deployment.md](deployment.md).

The production bucket and its credentials must meet these requirements; the code assumes them:

- **Permissions:** `s3:GetObject`, `s3:PutObject`, `s3:DeleteObject` and `s3:ListBucket` on the
  bucket. Without `ListBucket`, AWS answers `AccessDenied` instead of `NoSuchKey` for a missing
  photo, so the media route returns 500 instead of 404.
- **Versioning off** (or a lifecycle rule that expires noncurrent versions within a day).
  Deletes are by key, so in a versioned bucket a removed photo's bytes stay in an older
  version.
- **Switching storage needs a plan.** API instances on the old disk storage and the new bucket
  cannot read each other's photos. To move an environment whose photos must be kept: stop photo
  uploads and let those in progress finish, copy every key to the bucket, switch all instances
  to the bucket, and only then accept uploads again. Rolling back to disk storage loses access
  to photos uploaded since the switch.

`GET /v1/health/ready` checks the photo bucket as well as PostgreSQL and Redis, so an instance
that cannot reach storage reports itself as not ready (503) and gets no traffic. The daily
`cleanup` job deletes photos older than 24 hours that no report or issue points to, left behind
when a save failed; if any municipality database cannot be read, it deletes nothing.

## Photo privacy

A phone writes into every photo where and when it was taken and on which device. Residents
report anonymously and their photos show on the public map, so every upload passes through
`stripMetadata` (`@nit/db`) before it is stored: EXIF, XMP, IPTC, comments and
anything appended after the image are removed, from JPEG, PNG and WebP. The pixels, the
colour profile and a JPEG's orientation are kept, and nothing is recompressed. The report's
position comes from the map pin, never from the photo.

## Photo sizes

After an upload the worker's `media` job makes the photo at most 2048 px on its longest side and
stores a thumbnail beside it: at most 400 px, always WebP, key `<photo key>.thumb.webp`. Every
photo in a response has both links, `url` and `thumbnailUrl`.

- **A thumbnail link always works.** Until the thumbnail exists the API answers with the photo
  itself, cached for a minute only.
- **The thumbnail marks the photo as done.** It is written last, so a job that stopped half way
  runs again, and a finished photo is never compressed twice. An empty thumbnail means the file
  could not be read; the photo is then served as it is.
- **A daily sweep** queues every photo without a thumbnail: jobs lost while Redis was down, and
  photos stored before this existed. Those also lose the metadata they still carry.
- A thumbnail is deleted with its photo. `bytes` in the databases is the size as uploaded.

## Moving an issue to another municipality

A report can reach the wrong municipality (boundaries overlap, or the pin was a street
off). A manager hands the issue over with `POST /v1/staff/issues/{id}/transfer`.

- The issue **moves**: same ID, reference code, photos, supporters and history. In the
  other municipality it is `reported` again, without a team or an assignee.
- It is the one request that writes to a municipality database other than the caller's.
  It writes only the issue the caller gives away, and reads nothing back.
- Three databases, no shared transaction. `transferIssue` (packages/db) orders the steps
  so a crash never loses the issue: copy to the target, move the reports and the index
  row in main, then delete from the source. Until the last step the source still has the
  issue, and transferring again finishes the job (the copy is skipped by ID).

## Priority

Each issue has a priority score from 0 to 100, so staff can sort the list by what to look
at first (`GET /v1/staff/issues?sort=priority`). The formula is `priorityScore` in
`packages/shared/src/priority.ts`: severity (40), a hazard (25; the AI's list, or the one
staff put in its place), upvotes (20) and time waiting (15), with a floor of 90 for anything
critical or life-threatening. The weights are a starting point; they are named constants in
that file.

Many issues share a score: every one on the floor has exactly 90. Among equals the list puts
the more severe first, then the more supported, then the one that has waited longest.

The score is stored on the issue (`priority_score`) so the sort need not compute it. It is
derived and never edited: `recordIssueChange` recomputes it inside every issue change, and
the hourly `sla` job recomputes open issues, because waiting counts too. The issue detail
also returns the parts of the score as codes (`priorityReasons`) for the dashboard to explain.

## Audit log

Every change staff make in a municipality is recorded once: who, what, which record, when.
The log is the `audit_log` table of that municipality's own database, so it is never shared
between municipalities, and managers read it at `GET /v1/staff/audit-log`.

- **Written with the change.** `recordAudit` runs in the transaction that makes the change,
  so an entry exists exactly when its change does. For issues it is called inside
  `recordIssueChange`, the one function every issue write already goes through: a staff
  action on an issue cannot be left out.
- **Codes and IDs only.** An entry is an action code (`issue.status_changed`,
  `staff.updated`, …), the actor, the target and a few details. No text for a reader, no
  note a person typed, no email, no link or password.
- **Append-only, no foreign keys.** Entries are never edited or removed, and they outlive
  the record they describe: an issue transferred away leaves `issue.transferred_out` behind.
- **Staff only.** What residents and the system did is in each issue's history
  (`issue_event`), which travels with the issue.
- **The platform admin is recorded too** when they add a manager or send a setup link; they
  are not staff of the municipality, so the entry has their ID and no name.

- **Sign-ins and passwords.** A staff member signing in, choosing a password through a setup
  link or changing it is recorded in their municipality's log. Accounts are in the main
  database, so these entries are written just after, not in one transaction: when the
  municipality database is down or hangs, the sign-in still works (after 2 seconds at most)
  and only the entry is lost. Failed sign-ins and sign-outs are not recorded.

## Logs and metrics

**Following one request.** Every request gets an ID (`req_…`), returned as `X-Request-Id` and
in error bodies. Every log line written while handling it carries that ID, and so do the
background jobs it starts: search the logs of the API and the worker for one ID to see the
whole story of one report.

- Code logs with `new Logger(name)` as before. `@nit/logging` (`packages/logging`) adds the
  IDs from the surrounding request or job, so no function passes them along.
- A job added inside a request must go through `JobQueue`, or `withRequestId` in the worker.
  Requests for the same index sync are merged into one job, which keeps the first one's ID.
  Scheduled jobs have a job ID and no request ID.
- The API writes one line per request: method, path, status, error code, duration. The query
  is left out, because it can hold a resident's position. Health checks are not logged.
- Development prints readable lines; production prints one JSON object per line.

**Numbers.** `GET /v1/metrics` answers in the Prometheus text format, to a monitoring tool
that sends `METRICS_TOKEN` as bearer token. Without that setting the route answers 404.

| Metric                          | Shows                                                               |
| ------------------------------- | ------------------------------------------------------------------- |
| `http_request_duration_seconds` | Requests, errors and durations, by method, route pattern and status |
| `queue_jobs`                    | Jobs waiting, running, delayed and failed, for each queue           |
| `queue_metrics_up`              | 0 when Redis did not answer                                         |
| `process_…`, `nodejs_…`         | Memory, CPU and event loop delay of the API process                 |

The worker has no address of its own; `queue_jobs` shows whether it keeps up. A queue the
worker starts to process is added to `PROCESSED_QUEUES` in `@nit/shared`.
