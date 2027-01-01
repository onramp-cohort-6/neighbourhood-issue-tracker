# Running the backend locally

This guide takes you from nothing to the backend running on your own computer, with Swagger open
so you can try every endpoint. It takes about 15 minutes the first time, mostly downloads.

## 1. Install the tools (once)

| Tool               | Version        | Where to get it                                | Check it works  |
| ------------------ | -------------- | ---------------------------------------------- | --------------- |
| **Git**            | any recent     | https://git-scm.com/downloads                  | `git --version` |
| **Node.js**        | 22.12 or newer | https://nodejs.org (the LTS version)           | `node -v`       |
| **pnpm**           | 10             | installed with npm, below                      | `pnpm -v`       |
| **Docker Desktop** | any recent     | https://www.docker.com/products/docker-desktop | `docker info`   |

Install pnpm, the package manager the backend uses:

```bash
npm install -g pnpm@10
```

Docker Desktop runs the database, Redis and the photo storage for you, so you do not install those
yourself. **Open Docker Desktop and leave it running** whenever you work on the backend.

## 2. Get the code

```bash
git clone https://github.com/onramp-cohort-6/neighbourhood-issue-tracker.git
cd neighbourhood-issue-tracker/backend
```

Everything backend lives in the `backend/` folder. **Run every command in this guide from inside
`backend/`.**

## 3. Install the dependencies

```bash
pnpm install
```

This also installs git hooks that check formatting before each commit, but only when the commit
touches `backend/` files.

## 4. Create your settings file

The backend reads its settings from a file named `.env`. Copy the example, which already has
working values for your computer:

```bash
# PowerShell (Windows)
Copy-Item .env.example .env

# macOS, Linux or Git Bash
cp .env.example .env
```

You do not need to change anything in it to run locally. `.env` is never committed, so your copy
stays private.

## 5. Start the database, Redis and photo storage

```bash
pnpm infra:up
```

The first time, Docker downloads the images, which can take a few minutes. The command waits until
everything is ready. It starts:

| Service                                   | Address on your computer                   | Used for                                            |
| ----------------------------------------- | ------------------------------------------ | --------------------------------------------------- |
| PostgreSQL 17 (with PostGIS and pgvector) | `localhost:5433`                           | The main database and one database per municipality |
| Redis 7                                   | `localhost:6380`                           | Background jobs, rate limits, cache                 |
| RustFS (S3-compatible storage)            | `localhost:9000`, console `localhost:9001` | Report and resolution photos                        |
| Mailpit (catches email)                   | `localhost:1025`, inbox `localhost:8025`   | Invite and password-reset emails, kept locally      |

The ports are unusual on purpose, so they do not clash with a PostgreSQL or Redis you may already
have installed.

## 6. Create the tables and the demo data

```bash
pnpm db:migrate
pnpm db:seed
```

- `db:migrate` creates the tables in the main database and in every municipality database.
- `db:seed` creates a demo municipality with its own database, its teams, and demo staff accounts.

Both are safe to run again.

## 7. Run the backend

```bash
pnpm dev
```

This starts two programs and restarts them when you change code:

- **the API** on http://localhost:3000, which the apps call;
- **the worker**, which does the slow work in the background: classifying reports with the AI,
  routing them to a team, translating, syncing and cleaning up.

Leave this terminal open. Stop both with **Ctrl+C**.

### 7.1 With the AI service (optional)

Without it the backend uses a stand-in of its own: it classifies a report from keywords in its
text, translates nothing and never looks at a photo. That is enough to try every route. To run
the real service, which lives in the `ai/` folder next to `backend/`:

1. In `ai/`: copy `.env.example` to `.env`, run `pnpm install`, then `pnpm dev`. It listens on
   http://localhost:8000. As copied, it answers from fixed rules and needs no key
   (`AI_PROVIDER=stub`); with `AI_PROVIDER=openrouter`, a key and a model it asks a model, which
   costs money.
2. In `backend/.env`: set `CIVIC_AI_URL=http://localhost:8000` and `CIVIC_AI_TOKEN` to the value
   of `CIVIC_AI_TOKEN` in `ai/.env`.
3. Start `pnpm dev` again. The worker says in its log whether it reached the service: one line
   when it answered, an error line naming the setting to look at when it did not.

The service downloads the photos of a report from the API, so the API must be running and
`PHOTO_ALLOWED_ORIGINS` in `ai/.env` must name its address (http://localhost:3000 as copied).

## 8. Open Swagger

Open **http://localhost:3000/v1/docs** in your browser.

Swagger is the agreement between the backend and the apps. For every endpoint it shows what it
does, when to use it, which app uses it, who is allowed to call it, every validation rule and every
error, with examples. The top of the page explains the conventions: the error format, the error
codes and what the app should do for each, languages and issue statuses.

### 8.1 Try an endpoint anyone can call

1. Open **municipalities → GET /v1/municipalities**.
2. Click **Try it out**, then **Execute**.
3. You should see the demo municipality in the response, with its name in several languages.

### 8.2 Try it as a resident (mobile app)

Residents have no account. The app asks the server for an anonymous device ID once, then sends it
with every request.

1. Run **devices → POST /v1/devices** and copy the `deviceId` from the response.
2. Open **devices → GET /v1/devices/me/report-quota**, click **Try it out**, paste the ID into the
   `X-Device-Id` field, and run it. It shows 10 reports left for today.
3. Open **reports → POST /v1/reports**. Paste the same ID, choose one to three photos (JPEG, PNG or
   WebP), enter a location inside the demo municipality (for example latitude 33.98, longitude
   35.63) and run it.
4. Run **reports → GET /v1/reports/mine** with the same ID. A few seconds later your report shows
   as routed: the worker has classified it and passed it to a team.

### 8.3 Try it as staff (dashboard)

`db:seed` creates these accounts. They all use the password in `SEED_STAFF_PASSWORD` in your `.env`
file.

| Email                  | Role                       | Can                                                                   |
| ---------------------- | -------------------------- | --------------------------------------------------------------------- |
| `admin@demo.test`      | Platform admin             | Add municipalities and their first manager, see the platform overview |
| `manager@demo.test`    | Municipality manager       | Everything in the demo municipality: issues, teams, staff             |
| `viewer@demo.test`     | Viewer (read-only)         | See every issue and the dashboard numbers; change nothing             |
| `roads@demo.test`      | Field officer (roads)      | Work on the issues of their team                                      |
| `lighting@demo.test`   | Field officer (lighting)   | Same, for street lighting                                             |
| `sanitation@demo.test` | Field officer (sanitation) | Same, for sanitation                                                  |

1. Run **auth → POST /v1/auth/sign-in** with
   `{ "email": "manager@demo.test", "password": "…" }`.
2. Copy the `accessToken` from the response.
3. Click the **Authorize** button at the top of the page, paste the token, and confirm.
4. Now run the staff endpoints, for example **staff: issues → GET /v1/staff/issues**. The report
   you sent as a resident is in the list.
5. The token lasts 15 minutes. When requests start answering `401`, sign in again and authorize
   with the new token.

### 8.4 Other useful pages

- http://localhost:3000/v1/health/ready: whether the API can reach the database, Redis and the
  photo storage.
- http://localhost:9001: the RustFS console, to see the stored photos. Sign in with
  `S3_ACCESS_KEY_ID` and `S3_SECRET_ACCESS_KEY` from your `.env`.
- http://localhost:8025: Mailpit, where every email the API sends locally arrives (invites,
  password resets). Nothing leaves your computer. With `SMTP_HOST` empty in `.env`, emails
  appear in the terminal output of `pnpm dev` instead.

### 8.5 Make a weekly digest now

The worker makes one every Monday at 08:00. To get one at once, with `pnpm dev` running:

```bash
pnpm build
pnpm --filter @nit/worker run digest mun_demo
```

It covers the last seven days. Read it with `GET /v1/staff/digests` as a manager; the email to
the managers arrives in Mailpit. Without the ID, every active municipality gets one.

## 9. Run the tests (optional)

| Command             | What it checks                                                | Needs Docker |
| ------------------- | ------------------------------------------------------------- | ------------ |
| `pnpm test`         | Unit tests                                                    | No           |
| `pnpm test:e2e`     | End-to-end tests against the real database, Redis and storage | Yes          |
| `pnpm verify:quick` | Formatting, lint, build, type check and unit tests            | No           |
| `pnpm verify`       | Everything CI runs on a pull request                          | Yes          |

## 10. Stop, update and reset

### Stop

Press **Ctrl+C** in the `pnpm dev` terminal, then stop the containers. Your data is kept for next
time:

```bash
pnpm infra:down
```

### After pulling new changes

```bash
git pull
pnpm install
pnpm infra:up
pnpm db:migrate
```

Then compare your `.env` with `.env.example`. When a new setting is added, copy its line into your
`.env`; the API will not start if a required one is missing.

### Start again from empty data

This deletes the local database, Redis data and stored photos on **your** computer only:

```bash
docker compose down -v
pnpm infra:up
pnpm db:migrate
pnpm db:seed
```

## 11. If something goes wrong

| What you see                                                                      | What to do                                                                                                                     |
| --------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------ |
| `error during connect` or `dockerDesktopLinuxEngine` when running `pnpm infra:up` | Docker Desktop is not running. Open it, wait until it says it is running, and try again.                                       |
| `port is already allocated` (5433, 6380, 9000 or 9001)                            | Another program uses that port, often another project's containers. Stop them in Docker Desktop and run `pnpm infra:up` again. |
| `EADDRINUSE` for port 3000 on `pnpm dev`                                          | Something else is on port 3000, or a previous `pnpm dev` is still running. Close it, or set `API_PORT` in `.env`.              |
| `Invalid environment` when the API starts                                         | A setting is missing from `.env`. The message names it; copy that line from `.env.example`.                                    |
| `relation … does not exist`                                                       | The tables are missing or out of date. Run `pnpm db:migrate`.                                                                  |
| Sign-in answers `401`                                                             | Check the email, and that the password is the one in `SEED_STAFF_PASSWORD`. Run `pnpm db:seed` if you never did.               |
| `pnpm` is not recognised                                                          | Run `npm install -g pnpm@10`, then open a new terminal.                                                                        |

## 12. Where to read more

All in the `backend/` folder of the repository:

- `README.md`: what is in the folder and every command.
- [`docs/architecture.md`](architecture.md): how the backend is built and why (databases,
  background jobs, security).
- [`docs/backend-plan.md`](backend-plan.md): what is done, what comes next, and the open decisions.
- [`docs/backend-conventions.md`](backend-conventions.md): error codes, validation codes,
  languages, branches.
- [`docs/ai-contract.md`](ai-contract.md): **for the AI service**, the endpoints the backend
  calls (three it needs, four it can do without) and their exact format.

Questions or problems: ask Maroun, who owns the backend since 30 December 2026. Mariam Srour
built it until then.
