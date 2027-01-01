# Databases and sync

How data is split between the main database and the municipality databases, how the
two stay in step, and the rules every write follows. The tables are defined in
`packages/db/src/main/schema.ts` and `packages/db/src/municipality/schema.ts`.

## The split

```mermaid
flowchart LR
  subgraph main[Main DB: nit_main]
    municipality[municipality<br/>registry, boundary, db_ref]
    account[account<br/>staff sign-in]
    session[auth_session<br/>refresh tokens]
    report[report<br/>what residents send]
    index[issue_index<br/>copy of every issue]
  end
  subgraph mun[Municipality DB: one per municipality]
    role[field_role]
    staff[staff]
    issue[issue]
    ir[issue_report]
    media[issue_media]
    event[issue_event<br/>history, append-only]
    outbox[outbox]
  end
  issue -- "same transaction" --> outbox
  outbox -- "worker: index-sync" --> index
  report -- "worker: report-processing" --> issue
```

| Data                        | Lives in      | Why there                                                                      |
| --------------------------- | ------------- | ------------------------------------------------------------------------------ |
| Municipality registry       | Main          | Needed to find a municipality's database at all                                |
| Staff accounts and sessions | Main          | Sign-in must find the account before it knows the municipality                 |
| What staff do in their town | Municipality  | Field role and assignments are that municipality's business                    |
| Reports (with the device)   | Main          | Device data is never sent to a municipality; the unassigned pool lives here    |
| Issues, photos, history     | Municipality  | Isolation: a municipality's tickets can be backed up, moved or deleted alone   |
| Issue index                 | Main (a copy) | Public map, master admin and "my reports" read every municipality in one query |

**Never shared between municipalities:** issues, staff assignments, history. **Never
visible to staff:** the device behind a report.

## Main database

| Table          | Key points                                                                                                                                                 |
| -------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `municipality` | `db_ref` says where its database is; the password is a secret's name, never the password                                                                   |
| `account`      | Email is unique and lower case. `master_admin` has no municipality; every other role has exactly one (CHECK)                                               |
| `auth_session` | Hash of the current refresh token, plus the previous one to catch a stolen token being reused                                                              |
| `report`       | `status`: `received` → `routed` (has `issue_id`) or `unassigned`. 1 to 3 photos (CHECK). `attempts`, `last_error`, `adopted_at` (left the unassigned pool) |
| `issue_index`  | Key (municipality, issue). `source_version` = the issue's `version` when copied; only a newer one overwrites it. `held_back`: not shown to residents yet   |

## Municipality database

| Table          | Key points                                                                                                              |
| -------------- | ----------------------------------------------------------------------------------------------------------------------- |
| `field_role`   | Multilingual name and description (the AI routes by them) and the categories it handles                                 |
| `staff`        | `account_id` from the main DB, role (`field_officer`, `municipality_manager` or `viewer`), field role                   |
| `area`         | A named part of the municipality: multilingual name and outline (GiST index). Nothing points at it                      |
| `issue`        | Status, category, severity (codes, CHECKed), multilingual title and description, location, `version`, `embedding`       |
| `issue_report` | Every report behind an issue. `report_id` is the key, so one report can never count twice                               |
| `issue_media`  | Photos: the resident's (`report`) and the proof of the fix (`resolution`); objects in the S3 bucket, keys here          |
| `issue_event`  | Append-only history; it is also the audit trail. Never updated or deleted                                               |
| `outbox`       | Changes waiting to be copied to the main DB. Pending rows have a partial index; published ones are deleted after 7 days |
| `digest`       | One row per week (`week_start`): the week's figures as JSON, a multilingual summary, and when managers were emailed     |

## Conventions every table follows

- **IDs** are a type prefix plus 26 characters that start with the creation time:
  `iss_01jf3k8q2m7x9v4t6r1p0s5n8b`. Generated in the app (`newId`), unique without a
  round trip, and they sort by time, so "newest first" is `order by id desc` on the
  primary key.
- **Reference codes** (`7K3Q-9XPA`) are what residents see and read out. No I, L, O or U.
- **Codes, not text.** Status, category, severity, role and event type are codes from
  `@nit/shared`, and a CHECK constraint refuses anything else. The frontend translates.
- **Multilingual fields** have five columns (`_en`, `_ar`, `_fr`, `_i18n`, `_mt`), built
  by `localizedColumns()`, with a CHECK that at least one language is present.
- **Times** are `timestamptz`, returned as ISO 8601 UTC.
- **Locations** are PostGIS `geography(Point, 4326)`. Open issues have a partial GIST
  index, which is all the duplicate search reads.
- **Optimistic locking.** Every issue update bumps `version`. The API only updates when
  the caller's version matches, otherwise `409 VERSION_CONFLICT`.
- **Lists use keyset pagination** (`afterCursor`): `where (sort, id) < (cursor)` over a
  matching index. Never OFFSET.
- An index for a list sorted newest or largest first is declared **without** `.desc()`:
  PostgreSQL reads it backwards. drizzle's `.desc()` makes `DESC NULLS LAST`, which does not
  match the `ORDER BY … DESC` of our queries, so such an index is never used for sorting.

## Writing an issue

All writes go through `packages/db/src/issues/issue-writes.ts`, used by both the API and
the worker:

```ts
await tenantDb.transaction(async (tx) => {
  await tx.update(issue).set({ status: 'acknowledged', version: sql`version + 1` })...;
  await recordIssueChange(tx, issueId, [{ type: 'status_changed', ... }]);
});
```

`recordIssueChange` appends the history entry and the outbox row in the same
transaction. The change and its outbox row commit together or not at all, so the index
can never silently miss a change.

## Sync: municipality → main

```mermaid
sequenceDiagram
  participant A as API or worker
  participant T as Municipality DB
  participant Q as Redis queue
  participant W as Worker (index-sync)
  participant M as Main DB

  A->>T: one transaction: issue change + issue_event + outbox row
  A->>Q: index-sync {municipalityId} (deduplicated)
  Q->>W: job
  W->>T: lock pending outbox rows (for update skip locked)
  W->>M: upsert issue_index where source_version < new version
  W->>T: mark rows published, commit
  Note over W: every 30 s a sweep queues every active municipality
```

Why it cannot lose or corrupt data:

| What goes wrong                                       | What happens                                                       |
| ----------------------------------------------------- | ------------------------------------------------------------------ |
| The sync request never reaches Redis                  | The 30-second sweep finds the pending rows                         |
| The worker dies before writing the index              | Rows are still pending; the next run copies them                   |
| The worker dies after the index write, before marking | The next run copies them again; the version check makes it a no-op |
| Two workers sync the same municipality                | `skip locked` gives each different rows                            |
| Changes arrive out of order                           | An older version never overwrites a newer one                      |
| The index is lost or a municipality restored          | `republish-index.js` queues every issue again                      |

Several changes to one issue in a batch become one index write. Deduplication means a
burst of 100 changes costs one sync job, not 100: requests within half a second of each other
are one job, and that job starts 0.75 s after it was asked for, once the window that drops
requests has closed. A request is therefore never dropped for a sync that has already read
the outbox; the price is that the index is always at least 0.75 s behind.

## Areas

A manager names parts of the municipality and draws each on the map (`/v1/staff/areas`):
a neighbourhood, a market, a stretch of coast. The table is `area` in the municipality
database, at most 100 rows, each outline at most 1 000 points and checked with
`ST_IsValid` before it is stored.

No issue stores its area. An issue is in every area whose outline covers its point
(`ST_Covers`), asked when the issue is read, so an outline can be redrawn or removed
without writing to a single issue and without anything to sync. Areas may overlap; where
one name is needed it is the smallest area that covers the point. A name is kept as a
person wrote it: place names are not machine-translated.

Reads (`packages/db/src/areas.ts`): an issue's `areaId` is a sub-select in the query that
reads the issue (`areaIdAt`), and the staff list filters with `isInArea`. The public list
reads the issue index in the main database, which has no areas: for `areaId` the API
reads that one outline from the municipality's database (`areaOutline`) and hands it to
the query on the index (`isInOutline`), so the filter needs `municipalityId` with it.

Adding, changing and removing an area are in the audit log (`area.created`,
`area.updated`, `area.deleted`); the entry of a removal carries the name, which is
nowhere else afterwards.

## Followers

`issue_follower` (main database): an email address following an issue, unique per issue and
address, with its language and a hash of its unsubscribe token. The token is derived from the
follower's ID with `MEDIA_URL_SECRET`, so every email carries the same link.

A status change residents can see writes a second outbox row (`issue.status_notice`) in the
same transaction. The index sync adds a `notifications` job for it **before** marking the row
published, with the row's ID as job ID: a crash queues the job again, never loses it. The job
emails each follower whose `notified_change` is older and then sets it, so a retry reaches only
those who got nothing. Followers are deleted after the email of a final status (rejected,
can't fix), and by the daily cleanup 30 days after any other closing. After a merge the
notice names the issue that is kept (`mergedInto`): the last email links to it, and the
followers of the merged issue then follow the kept one (an address that followed both stays
once). This step also runs when nobody is left to email, so a run that died after its emails
still ends or moves the follows. A job that emails followers is tried eight times over about
two hours (`FOLLOWER_EMAIL_JOB_OPTIONS`), then stays with the failed jobs.

`confirmed_at` says since when the address counts. With `FOLLOW_CONFIRM_URL` unset it is set
when the row is added. With it set, a new row has none: the API queues a `notifications` job
(`confirmFollower`), the worker emails the address a link with the follower's token, and
`POST /v1/followers/confirm` sets the column. Until then neither a status change nor the
weekly question is emailed to the address. An address gets at most 3 confirmation emails a
day, counted in Redis under a hash of the address, whatever the device and the issue; one
that has not confirmed after 7 days is deleted by the daily cleanup. The address given with a
report (`report.follow_email`) goes the same way: the API counts it when the report arrives,
and the worker adds the follow unconfirmed and queues the email once the report is an issue.

## How long data is kept

The daily `cleanup` job deletes personal data by age. Two periods are settings of the worker, in
days since the issue was closed (`resolved`, `rejected`, `duplicate` or `cant_fix`) and last
changed; 0, the default, keeps the data for ever, and anything else is at least 7, as long as a
resolved issue can be reopened.

| Setting                 | What is deleted                                                                                                                   | What stays                                                                                                           |
| ----------------------- | --------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------- |
| `REPORT_RETENTION_DAYS` | The `report` rows of the issue: device key, place, the resident's words. Also reports given up on, that many days after they came | The issue with its title, description, history and number of reports. The resident no longer sees it in "My reports" |
| `PHOTO_RETENTION_DAYS`  | The `issue_media` rows of the issue, the resident's photos and the staff's                                                        | The issue, without photos                                                                                            |

A photo file goes in the same run, once neither a report nor an issue points to it. So
`PHOTO_RETENTION_DAYS` needs `REPORT_RETENTION_DAYS`, with the same number of days or fewer;
otherwise the worker does not start. `unassigned` reports are kept: a municipality may still get
them. Municipalities that are not active keep their photos until they are active again.

The other periods are fixed (`RETENTION_DAYS` in `packages/shared/src/jobs.ts`): followers 30 days
after the issue is closed, addresses that never confirmed 7 days, ended sessions 7 days.

## "Is it still there?"

An open issue is due for a check `STILL_THERE_AFTER_DAYS` (14) days after it was reported or
last confirmed (`issue.confirmed_at`, set by a "yes"). `still_there_yes` and `still_there_no`
count the answers since staff last changed the status; every third "no" (the third, the
sixth ...) sets `needs_review` through `recordIssueChange`, with a history entry of reason
`RESIDENTS_SAY_GONE`, so staff who cleared the mark are asked again if residents go on. Who answered
is not in the database: a Redis key (a hash of device and issue) that expires after 7 days
keeps a device to one answer. Every Monday at 09:00 the `notifications` queue asks the
followers of due issues by email; `still_there_asked_at` keeps that to once in 14 days (half
a day is taken off, so the sweep of two Mondays later does not miss by seconds).

## Weekly digest

Every Monday at 08:00 (Asia/Beirut) the worker computes each active municipality's last seven
days: new, resolved, open, overdue (open 14 days or more) and urgent issues, the categories,
the oldest open issue. A rejected report and an issue merged into another as a duplicate are
not counted as new. The figures are the request of the AI contract's `/summarize-digest`
(`digestFigures` in `packages/shared/src/digest.ts`) plus three for the dashboard. The AI
service only words it: a headline, a summary and up to five highlights, all stored (a
highlight keeps only the reference codes that were in the figures). Without the AI, or when
it fails, the worker writes a few plain sentences itself and there is no headline.

**Hotspots** are the municipality's areas (see Areas) with at least two new reports in the
week, the five busiest first, each under the smallest area that covers it. An area's name
goes in as one string: the first of Arabic, English and French that it has. A municipality
without areas has no hotspots. The worker's own summary names the busiest one.

**The week** is the seven days before the moment the job was due, not the moment it ran: a
worker that was down on Monday morning still writes Monday to Sunday. A job queued by hand
was due when it was queued.

**Running a week again** writes the row again, with two exceptions that protect what the AI
wrote: a run in which the AI does not answer leaves an AI-written week as it is, and a week
the AI wrote that has not reached every manager is sent as it is, without asking the AI
again.

**The email.** `emailed_to` lists the manager accounts the digest was sent to, written after
each email left, and `emailed_at` is set once all of them have it; from then on nobody is
emailed for that week. A run that could not reach someone emails only those still missing
the next time. A municipality the weekly run could not finish (an email not sent, its
database away) gets its own job for the same week: it starts after 5 minutes and is tried
6 times, waiting twice as long each time (`DIGEST_RETRY_JOB_OPTIONS`), then stays with the
failed jobs. Two runs of one week at the same moment can email a manager twice; a retry
never does.

## What residents see

One condition decides it, `IS_PUBLIC_ISSUE` in `packages/db/src/sync/index-sync.ts`: the
status is `reported`, `acknowledged`, `in_progress` or `resolved`, **and** the issue is not
held back. The public list, the map, the nearby search, the figures, the public page,
support, followers and "is it still there?" all use it.

| The report                                                         | `needs_review` | `held_back` |
| ------------------------------------------------------------------ | -------------- | ----------- |
| Analysed, a civic issue, the AI was sure                           | no             | no          |
| Analysed, a civic issue, confidence under the threshold            | yes            | no          |
| The analysis failed (AI down, timeout, an answer it could not use) | yes            | **yes**     |
| It gave the AI orders                                              | yes            | **yes**     |
| The AI saw no civic issue but was not sure enough to reject it     | yes            | **yes**     |

A held issue is released, and never held again:

- by a later analysis that finds a civic issue in a report that gave no orders (the hourly
  sweep, `ReanalysisService`);
- by any change a staff member makes to it: confirming or correcting the classification,
  a status change, an assignment, a merge, a transfer. `recordIssueChange` clears the flag
  for every entry whose actor is staff, so no route can forget to.

Until then staff see it as usual, with `heldBack: true`; the resident who sent it sees it
in "My reports" with `heldBack: true` and nobody else does. Residents' "no" answers to "is
it still there?" set `needs_review` and never hide an issue.

Why not hold back everything flagged: at the 0.9 threshold about a quarter of reports are
flagged for a low confidence alone, and most of those were classified correctly. Hiding
them would empty the map of real issues to protect residents from a wrong category label.

Issues created before migrations `main/0011` and `municipality/0013` keep `held_back =
false`: nothing is hidden after the fact.

## Report → issue (worker)

`apps/worker/src/reports/report-pipeline.ts`:

1. Load the report from the main DB. Skip it if it is not `received` (already done).
2. No municipality covers the point: mark it `unassigned` and stop. The sweep looks at the
   unassigned reports every two minutes (`adoptUnassignedReports`): one whose place an active
   outline now covers gets that municipality, becomes `received` again with no job counted,
   and goes through this list from the top.
3. Ask the AI (`CivicAI`, see `packages/shared/src/civic-ai.ts`): valid? category,
   severity, title. A failure or a 20-second timeout never stops the report: the issue
   is created with `needsReview`. So is an issue the AI was not sure of (a confidence
   below `AI_REVIEW_BELOW_CONFIDENCE`, 0.9 unless set). "Not a civic issue" rejects the
   report only when the AI was sure and the report gave it no orders; otherwise the issue
   is created with `needsReview` and a person decides.

   The report may carry the category the resident chose on the form (`report.category`).
   It is kept on the issue as `resident_category` and shown to staff next to the AI's; the
   AI's decides. Only while the analysis failed does the issue take the resident's category
   in place of `other`, still flagged and held back.

   An issue nothing vouches for is also created **held back** (`held_back`): residents do
   not see it until someone has checked it. See "What residents see" below.

4. In the municipality DB, one transaction, with an advisory lock on the category:
   - an open issue of the same category within 150 m, reported in the last 30 days:
     the report becomes an **upvote** on it;
   - otherwise a **new issue**, routed to the field role the AI picks.

   When the AI service is connected it decides instead whether the report is one of the open
   issues within 150 m ([ai-contract.md](ai-contract.md)); the fixed rule above is the fallback.

   **Embeddings.** The analysis may carry a vector of the issue. A new issue keeps it in
   `issue.embedding` (pgvector `vector(1024)`) with the model that made it in
   `embedding_model`. There is no index on it: the candidates come from the place, and the
   distance is computed for those few rows only. For each open issue near a new report, the
   database computes `1 - (embedding <=> report vector)` and the result goes to the AI as
   `similarity`. It is null when either side has no vector or the models differ; a vector
   that is not 1024 long, or all zeros, is not stored. Nothing depends on a vector being there.

5. Mark the report `routed` with its issue, then request an index sync.

Running it twice is harmless: `issue_report.report_id` is unique, so a retry finds the
issue it already created. A report still `received` after two minutes is re-queued by
the sweep, and again each time it is twice as old (4, 8, 16 ... minutes), so an outage of a
day does not end it. `report.attempts` counts these jobs. After 12 of them, the last about
34 hours after the report was sent, it is given up on: it stays `received` for a person
(`last_error` says why), the worker logs one error line, and it is counted in
`reports_given_up` (`GET /v1/metrics`) and in `givenUpReports` (`GET /v1/admin/overview`).

**Analysing again.** An issue made while the AI could not be asked is `other`, has no team
and waits in the review list, with a `CLASSIFICATION_FAILED` entry in its history. Every
hour the worker asks the AI again about the ten oldest of each municipality: still
`reported` and flagged, at most seven days old, and not touched by staff. A success fills
in the category, severity, title, description, hazards, vector and, when the issue has
none, the team, and adds a `classified` entry with `reanalysed: true`. It only fills in: a
likely duplicate becomes a `POSSIBLE_DUPLICATE` suggestion and "not a civic issue" keeps
the issue in the review list; nothing is merged or rejected this late. The answer is
dropped when the issue changed while the AI was asked (`issue.version`). A failure of the
issue's own (a photo that cannot be used, a bad answer, no answer in time) is counted in
`tries` on the `CLASSIFICATION_FAILED` entry, three at most; when the whole service is
down, busy or out of budget the run stops for that municipality and counts nothing.

**What staff rewrote.** An `edited` entry, by a staff member, for a change of the title or
the description: `data.edited` lists the languages rewritten per field, and `data.previous`
what those languages said before, so no text is lost. The audit log gets `issue.edited`.

**Why the system decided.** Each automatic step leaves its reason in `issue_event.data`, so
the history alone answers "why this category, why this team, why merged":

| Step                  | Entry                               | What `data` holds                                           |
| --------------------- | ----------------------------------- | ----------------------------------------------------------- |
| Category and severity | `classified`, by the system         | `category`, `confidence`, `hazards`, `ai`                   |
| Team                  | `assigned`, by the system           | `fieldRoleId`, `matchedBy` (`ai` or `rule`), `ai`           |
| Report merged         | `upvoted`, with a `reportId`        | `matchedBy`; from the AI also `verdict`, `confidence`, `ai` |
| Suggested duplicate   | `note`, reason `POSSIBLE_DUPLICATE` | `possibleDuplicateOf`, `matchedBy`, `verdict`, `confidence` |
| Photos of the fix     | `note`, reason `RESOLUTION_CHECK`   | `verdict`, `confidence`, `ai`                               |

`ai` is the `meta` of the AI's answer: `model`, `promptVersion`, `latencyMs`. `matchedBy` is
`rule` when no model answered (`meta.model` is null): the team came from the fixed category
rule, or distance and category alone merged the report. No `assigned` entry is written when
no team was found. The API returns `category`, `fieldRoleId` and `matchedBy` to all staff
and what the AI said (`ai`: confidence, verdict, model, prompt) to managers only.

## Jobs

| Queue               | Job                           | When                                             | Does                                                                                                                                                                                                    |
| ------------------- | ----------------------------- | ------------------------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `report-processing` | `{ reportId }`                | After intake                                     | The pipeline above                                                                                                                                                                                      |
| `report-processing` | `{ sweep: true }`             | Every 2 minutes                                  | Re-queues stuck reports whose next job is due                                                                                                                                                           |
| `report-processing` | `{ reanalyse: true }`         | Every hour                                       | Asks the AI again about issues it missed                                                                                                                                                                |
| `media`             | `{ path }`                    | After each upload                                | Resizes the photo, strips its metadata, makes the thumbnail                                                                                                                                             |
| `media`             | `{ sweep: true }`             | Daily                                            | Queues the photos that have no thumbnail yet                                                                                                                                                            |
| `index-sync`        | `{ municipalityId }`          | After every issue change                         | Copies the outbox to the index, queues the status notices                                                                                                                                               |
| `index-sync`        | `{ sweep: true }`             | Every 30 seconds                                 | Queues a sync for every active municipality                                                                                                                                                             |
| `notifications`     | One status change             | From the outbox                                  | Emails the followers of the issue; after a merge, moves them to the issue that is kept                                                                                                                  |
| `notifications`     | `{ confirmFollower }`         | After a follow, when `FOLLOW_CONFIRM_URL` is set | Emails the link that confirms the follow                                                                                                                                                                |
| `notifications`     | `{ sweep: true }`             | Mondays 09:00, Beirut                            | Asks the followers of old open issues whether the problem is still there                                                                                                                                |
| `translation`       | One issue or field role       | New issue, edit, transfer, team change           | Fills the languages nobody entered                                                                                                                                                                      |
| `translation`       | `{ sweep: true }`             | Every hour                                       | Queues recent issues and roles still missing a language                                                                                                                                                 |
| `verification`      | `{ municipalityId, issueId }` | After each resolve                               | Asks the AI whether the photos show the problem fixed                                                                                                                                                   |
| `sla`               | `{}`                          | Every hour                                       | Refreshes the priority score of open issues                                                                                                                                                             |
| `digest`            | `{}` or one municipality      | Mondays 08:00, Beirut                            | Stores the week's digest, emails the managers                                                                                                                                                           |
| `cleanup`           | `{}`                          | Daily                                            | Deletes published outbox rows, dead sessions, followers of long-closed issues, addresses that never confirmed a follow and orphaned photos; reports and photos of closed issues when a retention is set |

Every payload has a zod schema in `packages/shared/src/jobs.ts`. The API checks it
before adding a job and the worker checks it again (`JobProcessor`); a malformed job
fails at once without retries. Other jobs are tried 3 times with exponential backoff
(5, 10 seconds). Three kinds wait longer, because what they need stays away for minutes: an
email to a follower and the AI's opinion on a fix are tried 8 times over about two hours,
and a digest that could not be finished 6 times over about two and a half hours. After its last
try a job stays in the failed set for 14 days for review.

## Changing the schema

See the `backend-migration` notes in `backend-plan.md`. In short: edit the schema file,
`pnpm db:generate`, remove the quotes drizzle-kit puts around `"geography(...)"`, review
the SQL, `pnpm db:migrate`. `pnpm db:generate` also stores each new snapshot
(`migrations/*/meta/*_snapshot.json`) on one line: it is generated, nobody reviews it, and
this way a schema change reads in a pull request as the SQL it is. Adding a category or status means a new migration, because
the CHECK constraints list them.
