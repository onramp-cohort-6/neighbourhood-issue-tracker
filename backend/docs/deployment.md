# Deploying the backend

How to run the backend in production: what the images are, what has to run before a
release, and the two ways to host it. For running it on your own computer, see
[getting-started.md](getting-started.md).

## What runs in production

| Piece             | What it is                                                    | Reachable from outside |
| ----------------- | ------------------------------------------------------------- | ---------------------- |
| **API**           | `nit-api` image. Serves the REST API on port 3000.            | Yes, behind HTTPS      |
| **Worker**        | `nit-worker` image. Runs the background jobs. No HTTP server. | No                     |
| **Setup**         | The worker image running the migrations and the bucket setup. | No, runs then exits    |
| **PostgreSQL 17** | With PostGIS and pgvector. The main and municipality DBs.     | No                     |
| **Redis 7**       | Queues, rate limits, cache. Must keep its data on restart.    | No                     |
| **Photo storage** | Any S3-compatible bucket: RustFS, AWS S3, Cloudflare R2, …    | No                     |

The API can run as several copies behind a load balancer: it keeps no state of its own.
The worker unpacks photos in memory to resize them, two at a time: give it 1 GB.

Run **one** worker to start with; more copies are safe but only needed when the queues
fall behind.

## The images

One `Dockerfile` builds both images. Run from the `backend/` folder:

```bash
docker build --build-arg APP=api    -t nit-api    .
docker build --build-arg APP=worker -t nit-worker .
```

- They contain only the compiled code and production dependencies, on Node 22 Alpine,
  and run as the unprivileged `node` user.
- Both images also contain the migration and bucket commands, so the same image runs the
  setup step.
- Stopping a container lets running requests and jobs finish first.

## Before every release: the setup step

Run this once per release, **before** the new API and worker start, with the same settings
as the API:

```bash
node packages/db/dist/cli/migrate.js        # main database, then every municipality database
node packages/db/dist/cli/create-bucket.js  # creates the photo bucket if it is missing
```

Both are safe to run again. The migrations only add to the schema, so the old version
keeps working while they run. If a migration fails, the command names the database and
stops; fix it before starting the new version.

Never run `db:seed` in production: it creates the demo municipality and demo accounts.

## Option 1: everything on one server

`docker-compose.prod.yml` runs the whole backend on a single server with Docker: database,
Redis, RustFS, the setup step, the API and the worker. Only the API is published.

1. Install Docker on the server and copy the repository's `backend/` folder to it (or clone
   the repository).
2. Create the settings file and fill in every `CHANGE_ME`:

   ```bash
   cp .env.production.example .env.production
   openssl rand -hex 32   # run once per secret
   openssl rand -hex 10   # S3_ACCESS_KEY_ID (20 characters)
   openssl rand -hex 20   # S3_SECRET_ACCESS_KEY (40 characters)
   ```

   Use hex, not base64: a base64 password can contain `/` or `+`, and a `/` makes
   `MAIN_DATABASE_URL` invalid, so the API and worker refuse to start.

   The password in `MAIN_DATABASE_URL` must match `POSTGRES_PASSWORD`, and so must
   `TENANT_DB_PASSWORD` here, because every database is on the same server.

   With a model (`AI_PROVIDER=openrouter`), the key goes in a second file that only the AI
   service is given:

   ```bash
   cp .env.ai.production.example .env.ai.production && chmod 600 .env.ai.production
   ```

3. Start everything:

   ```bash
   docker compose -f docker-compose.prod.yml --env-file .env.production up -d --build
   ```

   The setup step runs first; the API and the worker start only if it succeeds.

4. Check it: `curl http://localhost:3000/v1/health/ready` answers `"status": "ok"`.
5. Put HTTPS in front of port 3000 (for example Caddy, Nginx or the hosting provider's
   load balancer) and point your domain at it.

**To release a new version:** pull the new code, then run the same `up -d --build` command.
The setup step runs the new migrations before the new API and worker start.

Then set up the daily backup: [Backups](#backups).

## Option 2: managed services

For a larger deployment, use the hosting provider's database, Redis and storage, and run
only the two images (for example on Railway, Render, Fly.io, AWS ECS or Kubernetes):

| Need          | Requirement                                                                                                                          |
| ------------- | ------------------------------------------------------------------------------------------------------------------------------------ |
| PostgreSQL 17 | The `postgis` and `vector` extensions. The user must be allowed to **create databases**: adding a municipality creates its database. |
| Redis 7       | Persistence on (AOF), and the eviction policy `noeviction`, so queued jobs are never dropped.                                        |
| Storage       | An S3-compatible bucket and a key limited to it (see [architecture.md](architecture.md#local-infrastructure--built)).                |

Then:

- run the **setup** step as a one-off job before each release (most providers call this a
  release or pre-deploy command);
- start the API with `node apps/api/dist/main.js` (the image's default) and give it a
  health check on `/v1/health/ready`;
- start the worker with the worker image's default command.

## Backups

For option 1. The server keeps running during a backup:

```bash
scripts/backup.sh /var/backups/nit
```

- It writes `/var/backups/nit/<time>/`, with one dump per database and their checksums, and
  keeps one copy of the photos in `/var/backups/nit/photos`, adding only what changed.
- Run it every night with cron: `0 2 * * * cd /path/to/backend && scripts/backup.sh /var/backups/nit`.
  A failed run ends with an error and leaves a folder named `<time>.partial`.
- Dumps older than 14 days are deleted; set `KEEP_DAYS` to change that. Photos are never
  deleted from the copy.
- **Copy the folder to another machine.** A backup on the same server is lost with it. It holds
  personal data and password hashes: encrypt it and limit who can read it.
- **Keep `.env.production` somewhere safe too**, apart from the backups. Without the same
  `DEVICE_ID_SECRET`, every resident loses their device ID and with it their "my reports".

To restore, on the same server or a new one with the same `.env.production`:

```bash
scripts/restore.sh /var/backups/nit/20260131T020000Z            # onto an empty server
scripts/restore.sh /var/backups/nit/20260131T020000Z --replace  # deletes the current data
docker compose -f docker-compose.prod.yml --env-file .env.production up -d --build
```

- Everything after the backup is lost: with a nightly backup, up to a day.
- All dumps are loaded beside the current databases before anything is replaced, so a damaged
  backup changes nothing. That needs free disk space for a second copy.
- Newer migrations are applied, and the worker rebuilds the public index and picks up reports
  that were not processed yet.
- The databases are dumped one after the other. An issue transferred to another municipality
  during those seconds can end up in both or in neither, so run the backup at night.
- **Try a restore on another machine before going live**, and again now and then.

For option 2, use the provider's automatic backups, for **every** database (each municipality
has its own) and with versioning on for the bucket. After restoring one of them, run
`node packages/db/dist/cli/republish-index.js` once with the settings of the API.

## Settings

Every setting is listed in `.env.production.example` with what it does. The ones that
matter most:

- **Secrets** (`DEVICE_ID_SECRET`, `JWT_SECRET`, `MEDIA_URL_SECRET`): long random values,
  different from each other and from development. Keep them in the provider's secret
  store. Changing one has side effects, listed in the example file.
- **`CORS_ORIGINS`**: the dashboard addresses, or browsers will refuse to call the API.
- **`TRUST_PROXY_HOPS`**: how many proxies are in front of the API, normally 1. The API limits
  new resident device IDs per network address. With 0 behind a proxy, all residents count as
  one address and new installs get `RATE_LIMITED`; with a number too high, a script can invent
  its address and avoid the limit. Raise `DEVICES_PER_ADDRESS_PER_HOUR` if residents on one
  mobile network are refused. The same address decides how many devices may support one
  issue in a day (`SUPPORTS_PER_ADDRESS_PER_ISSUE_PER_DAY`, 10).
- **`PUBLIC_API_URL`**: the public HTTPS address of the API, used in the photo links the
  API hands out.
- **`FOLLOW_CONFIRM_URL`**: the page of the resident app that confirms a follow, with
  `{token}`. While it is empty, any device can put any address on the updates of an issue
  (20 requests a day per device). Set it once the app has the page: an address then gets
  one confirmation email, and updates only after its link is opened. The API and the worker
  read it from the same file; a worker without it fails the confirmation jobs.
- **`REPORT_RETENTION_DAYS`, `PHOTO_RETENTION_DAYS`**: how many days after an issue was closed
  the daily cleanup deletes the reports behind it, and its photos. 0, the default, keeps them
  for ever. What goes and what stays is in [database.md](database.md#how-long-data-is-kept).
  Only the worker reads them. They do not reach into the [backups](#backups): a dump keeps what
  it holds until it is deleted, and the copy of the photos keeps every photo.
- **The AI service** (`ai` in `docker-compose.prod.yml`, built from `ai/`): set
  `CIVIC_AI_TOKEN` (same `openssl rand -hex 32`) and `AI_PROVIDER`. With `stub` it answers
  with fixed rules at no cost; with `openrouter` it also needs `OPENROUTER_MODEL`, and
  `OPENROUTER_API_KEY` in `.env.ai.production` (a file of its own, so that the API and the
  worker never hold the key), and spends at most `AI_DAILY_BUDGET_USD` a day. Set
  `OPENROUTER_EMBEDDING_MODEL` as well, or no vectors are stored and duplicates are found
  by distance and category alone. The worker reaches it at `http://ai:8000`, waits at
  start until it answers, and starts without it when it does not come up. It downloads
  report photos from the API inside the network
  (`http://api:3000`), so it needs no public address. When it is down or over budget,
  reports are still routed, with a placeholder title, for staff to review. The three
  `FEATURE_...` settings switch off, one by one, the comparison with nearby issues, the
  check of repair photos and the category suggestions; the backend then does without them.
- **`STAFF_SETUP_URL`**: the dashboard page that opens invite and password-reset links.
- **Email** (invites and password resets) goes through the SMTP server of any provider
  (Amazon SES, Resend, Postmark, Mailgun, Brevo, Google Workspace, ...):

  | Setting                      | What it is                                                                                                                                          |
  | ---------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------- |
  | `SMTP_HOST`                  | The provider's SMTP server. Empty: no email is sent, see below.                                                                                     |
  | `SMTP_PORT`                  | 587 unless set.                                                                                                                                     |
  | `SMTP_SECURE`                | `false` for port 587 (the connection is upgraded with STARTTLS), `true` for port 465.                                                               |
  | `SMTP_USER`, `SMTP_PASSWORD` | The sign-in the provider gives; both or neither. With them, the API refuses to sign in over a connection that is not encrypted.                     |
  | `MAIL_FROM`                  | The sender, `Name <address>` or an address, on a domain verified with the provider (SPF and DKIM), or emails land in spam. Needed with `SMTP_HOST`. |

  With `SMTP_HOST` empty, the API starts, warns once in the log and writes only the
  subject of each email there, never an address. Whoever invites a staff member always gets the
  setup link back as well, so a failed email never blocks an invite. A failed send is logged
  with the error code only (`Email not sent: EAUTH`), never the address or the link.

- **`NODE_ENV=production`**: the API then no longer creates the bucket by itself (the setup
  step does), and without `SMTP_HOST` the contents of emails, such as setup links, are no
  longer written to the log.

If a required setting is missing or wrong, the API or worker stops at start with
`Invalid environment` and the name of the setting.

## Health checks

| Address                | Answers `200` when                                     | Use it for                   |
| ---------------------- | ------------------------------------------------------ | ---------------------------- |
| `GET /v1/health`       | The API process is running.                            | Restarting a stuck container |
| `GET /v1/health/ready` | The API can reach the database, Redis and the storage. | Sending traffic to a copy    |

The worker has no address; a stopped worker shows as jobs piling up in Redis.

## Logs and metrics

In production the API and the worker write one JSON object per line. To follow a problem
someone reports, search both for the `requestId` they were shown:

```
docker compose -f docker-compose.prod.yml --env-file .env.production logs api worker | grep req_8f2a41c09d3b7e65
```

To collect numbers, set `METRICS_TOKEN` and point a Prometheus-compatible tool at
`GET /v1/metrics` with that token as bearer token. Worth an alert:

- `queue_jobs{state="waiting"}` keeps growing: the worker is down or too slow;
- `queue_jobs{state="failed"}` grows: jobs gave up after their retries;
- `reports_given_up` above 0: a resident's report never became an issue (see `report.last_error`);
- answers with status `500` in `http_request_duration_seconds_count`.

## Still to decide before going live

- **How long to keep reports and photos:** the `..._RETENTION_DAYS` settings above. Until they
  are set, everything is kept.
- **Email provider:** any SMTP server works (the `SMTP_*` settings above); which provider, and
  the sender's domain, are still to choose. Until then no email is sent.
- **Hosting:** where the team will deploy, which decides between option 1 and option 2.
- **Swagger in production:** `/v1/docs` is public by default. It holds no secrets; to hide it,
  set `API_DOCS_ENABLED=false` in `.env.production` and restart the API.
