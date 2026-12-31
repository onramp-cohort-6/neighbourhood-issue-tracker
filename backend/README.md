# Backend

The backend of the Neighbourhood Issue Tracker: the REST API, the background worker and the
database. Everything backend lives in this `backend/` folder; run every command below from
here.

Owner: Maroun, since 30 December 2026. Built by Mariam Srour until then.

## What is in this folder

```
apps/
  api/        NestJS REST API (modular monolith)            -> http://localhost:3000/v1
  worker/     NestJS background worker (BullMQ queues)
packages/
  shared/     Types and rules used by backend AND frontend: roles, issue status
              machine, error codes, queue names, zod schemas
  db/         Drizzle schemas + migrations for the main DB and the municipality DBs,
              and the tenant resolver (TenantDbProvider)
docs/
  architecture.md   How the backend is built and why
  backend-plan.md   What is done, what comes next, open decisions
  getting-started.md   Step-by-step setup for a new teammate
  frontend-guide.md    Screens and their endpoints, a typed client, open differences
  deployment.md   Production images, the release setup step, hosting options
  backend-conventions.md   Branches, error and validation codes, languages
```

## Getting started

New to the project? Follow the step-by-step guide in
[docs/getting-started.md](docs/getting-started.md): cloning, setup, trying the API in Swagger as a
resident and as staff, and fixing common problems. The short version:

Building the frontend? Then read [docs/frontend-guide.md](docs/frontend-guide.md).

You need Node 22+, pnpm 10 and Docker Desktop.

```bash
npm install -g pnpm@10      # once
pnpm install
cp .env.example .env        # PowerShell: Copy-Item .env.example .env

pnpm infra:up               # PostgreSQL 17 + PostGIS + pgvector on :5433, Redis on :6380, RustFS on :9000, Mailpit on :8025
pnpm db:migrate             # main DB, then every municipality DB
pnpm db:seed                # demo municipality with its own database

pnpm dev                    # API + worker, with reload
```

Then open:

- http://localhost:3000/v1/docs — **API docs (Swagger): every endpoint, who can call it, its validation and errors**
- http://localhost:3000/v1/health/ready — database, Redis and photo storage status
- http://localhost:3000/v1/geo/resolve?lat=33.98&lng=35.63 — which municipality owns a point

## Commands

| Command             | Does                                                            |
| ------------------- | --------------------------------------------------------------- |
| `pnpm dev`          | Run API and worker in watch mode                                |
| `pnpm build`        | Build every package                                             |
| `pnpm lint`         | Lint with oxlint                                                |
| `pnpm test`         | Unit tests (no database needed)                                 |
| `pnpm test:e2e`     | End-to-end tests against the Docker database and Redis          |
| `pnpm verify:quick` | Format, lint, build, typecheck, unit tests (runs on every push) |
| `pnpm verify`       | Everything CI runs, including end-to-end tests                  |
| `pnpm db:generate`  | Create migrations after editing a schema in `packages/db`       |
| `pnpm db:migrate`   | Apply migrations to the main DB and all municipality DBs        |
| `pnpm db:seed`      | Create the demo municipality (local only)                       |
| `pnpm db:bucket`    | Create the photo bucket if missing (production setup)           |
| `pnpm db:boundary`  | Check a GeoJSON outline for a municipality; `--write` stores it |
| `pnpm infra:down`   | Stop the Docker services                                        |

## Working together

- Branch per piece of work, named `<area>/<what>`: `backend/auth-staff`, `frontend/report-form`, `ai/triage-chain`.
- Open a pull request into `main`. CI runs lint, build, unit and end-to-end tests.
- Anything the frontend and backend both need (a status, an error code, a request shape) goes in
  `packages/shared`, so there is one definition.
- Every API error has the same shape — see [docs/architecture.md](docs/architecture.md#api-conventions).
