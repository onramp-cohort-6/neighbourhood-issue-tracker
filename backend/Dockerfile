# Production image for the API or the worker. One Dockerfile, two images:
#
#   docker build --build-arg APP=api    -t nit-api    .
#   docker build --build-arg APP=worker -t nit-worker .
#
# Both images also carry the migration and bucket commands (packages/db), so the same
# image runs the one-off setup before a release. Build from the backend/ folder.

ARG NODE_VERSION=22

# ---- base: Node with the pinned pnpm --------------------------------------------------
FROM node:${NODE_VERSION}-alpine AS base
ENV PNPM_HOME=/pnpm PATH=/pnpm:$PATH CI=true
RUN corepack enable
WORKDIR /app

# ---- build: every dependency, then compile all packages ------------------------------
FROM base AS build
# Manifests first, so the install layer is reused while only source code changes.
COPY package.json pnpm-lock.yaml pnpm-workspace.yaml ./
COPY apps/api/package.json apps/api/
COPY apps/worker/package.json apps/worker/
COPY packages/db/package.json packages/db/
COPY packages/logging/package.json packages/logging/
COPY packages/mail/package.json packages/mail/
COPY packages/shared/package.json packages/shared/
RUN --mount=type=cache,id=pnpm,target=/pnpm/store pnpm install --frozen-lockfile
COPY . .
RUN pnpm build

# ---- deps: production dependencies of one app and the packages it uses ---------------
FROM base AS deps
ARG APP
RUN test -n "$APP" || (echo "Set --build-arg APP=api or APP=worker" && exit 1)
COPY package.json pnpm-lock.yaml pnpm-workspace.yaml ./
COPY apps/api/package.json apps/api/
COPY apps/worker/package.json apps/worker/
COPY packages/db/package.json packages/db/
COPY packages/logging/package.json packages/logging/
COPY packages/mail/package.json packages/mail/
COPY packages/shared/package.json packages/shared/
RUN --mount=type=cache,id=pnpm,target=/pnpm/store \
  pnpm install --prod --frozen-lockfile --filter "@nit/${APP}..."

# ---- runtime: compiled code and production dependencies only -------------------------
FROM node:${NODE_VERSION}-alpine AS runtime
ARG APP
ENV NODE_ENV=production APP=${APP}
WORKDIR /app
COPY --from=deps --chown=node:node /app ./
COPY --from=build --chown=node:node /app/packages/shared/dist packages/shared/dist
COPY --from=build --chown=node:node /app/packages/db/dist packages/db/dist
COPY --from=build --chown=node:node /app/packages/logging/dist packages/logging/dist
COPY --from=build --chown=node:node /app/packages/mail/dist packages/mail/dist
COPY --from=build --chown=node:node /app/packages/db/migrations packages/db/migrations
COPY --from=build --chown=node:node /app/apps/${APP}/dist apps/${APP}/dist
USER node
EXPOSE 3000
# Node handles SIGTERM itself, so the app's shutdown hooks run when the container stops.
CMD ["sh", "-c", "exec node apps/${APP}/dist/main.js"]
