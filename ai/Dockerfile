# syntax=docker/dockerfile:1

# The AI service as a container.
#
# Build from the repository root, because the service links to the backend's contract
# package (backend/packages/shared) and needs it in the image:
#
#   docker build -f ai/Dockerfile -t nit-ai .
#
# Needs BuildKit (the default builder of current Docker): it reads
# ai/Dockerfile.dockerignore, which lets only the files named below into the build.

# Debian slim with Node 22, pinned by digest so a rebuild gets the same base.
# To update: look up the new digest of node:22-bookworm-slim and replace it here.
ARG NODE_IMAGE=node:22-bookworm-slim@sha256:c88745c2d38bc82ba20d2bdfdb18423b1d2b8968dbcfc6dbae140044ed14b31e

# ---- pnpm, as pinned in each package.json ---------------------------------------
FROM ${NODE_IMAGE} AS base
ENV COREPACK_ENABLE_DOWNLOAD_PROMPT=0 CI=true
RUN corepack enable

# ---- the contract package, compiled ----------------------------------------------
FROM base AS contract
WORKDIR /repo/backend
# Manifests first: this layer is rebuilt only when dependencies change.
COPY backend/package.json backend/pnpm-lock.yaml backend/pnpm-workspace.yaml backend/tsconfig.base.json ./
COPY backend/packages/shared/package.json packages/shared/
# The backend's own install hook configures git, which has no place in an image.
RUN pnpm install --frozen-lockfile --filter @nit/shared --ignore-scripts
COPY backend/packages/shared packages/shared
RUN pnpm --filter @nit/shared build

# ---- the service, compiled ---------------------------------------------------------
FROM base AS build
COPY --from=contract /repo/backend /repo/backend
WORKDIR /repo/ai
COPY ai/package.json ai/pnpm-lock.yaml ./
RUN pnpm install --frozen-lockfile
COPY ai/tsconfig.json ai/tsconfig.build.json ./
COPY ai/src src
RUN pnpm build

# ---- what the service needs to run, and nothing it needs only to build ------------
FROM base AS runtime-deps
WORKDIR /repo/backend
COPY backend/package.json backend/pnpm-lock.yaml backend/pnpm-workspace.yaml ./
COPY backend/packages/shared/package.json packages/shared/
RUN pnpm install --frozen-lockfile --filter @nit/shared --prod --ignore-scripts
WORKDIR /repo/ai
COPY ai/package.json ai/pnpm-lock.yaml ./
RUN pnpm install --frozen-lockfile --prod

# ---- the image that runs -----------------------------------------------------------
FROM ${NODE_IMAGE} AS runtime
ENV NODE_ENV=production
# The same layout as the repository: ai/node_modules links to ../backend/packages/shared.
COPY --from=runtime-deps /repo /repo
COPY --from=contract /repo/backend/packages/shared/dist /repo/backend/packages/shared/dist
COPY --from=build /repo/ai/dist /repo/ai/dist
WORKDIR /repo/ai

# Not root: the files above belong to root and this user can only read them.
USER node
EXPOSE 8000
HEALTHCHECK --interval=30s --timeout=3s --start-period=10s --retries=3 \
  CMD ["node", "-e", "fetch('http://127.0.0.1:' + (process.env.AI_PORT || 8000) + '/health').then((r) => process.exit(r.ok ? 0 : 1), () => process.exit(1))"]
# Node directly, not through pnpm: the stop signal must reach the service itself.
CMD ["node", "dist/main.js"]
