# syntax=docker/dockerfile:1.7

# Where the compiled app comes from (K077, T700 OPS-29):
#   builder  (default) compile from source: standalone `docker build .` and
#            `docker compose build` (OPS-04).
#   prebuilt the release workflow passes the `build/` that verify-and-build
#            already compiled, so the tarball and the images ship the same
#            build ("build once, package twice"). The context must then be
#            the unpacked release tarball, which holds `build/`.
ARG BUILD_FROM=builder

# ---- Stage 1: Install all dependencies ----
FROM node:24-alpine AS deps
WORKDIR /app
COPY package.json package-lock.json ./
RUN npm ci

# ---- Stage 2: Build application (standalone `docker build .`, OPS-04) ----
FROM deps AS builder
WORKDIR /app
COPY . .
ENV NODE_OPTIONS="--max-old-space-size=8192"
RUN npm run build

# ---- Stage 2b: Use a build compiled outside Docker (release, OPS-29) ----
FROM scratch AS prebuilt
COPY build /app/build

# Only the stage BUILD_FROM names is built; BuildKit skips the other one.
FROM ${BUILD_FROM} AS app-build

# ---- Stage 3: Production dependencies only ----
FROM node:24-alpine AS prod-deps
WORKDIR /app
COPY package.json package-lock.json ./
RUN npm ci --omit=dev && npm cache clean --force

# ---- Stage 4: Runtime image (web & worker share this image, OPS-23/27) ----
FROM node:24-alpine AS runtime
WORKDIR /app
ENV NODE_ENV=production
ENV PORT=3333
ENV HOST=0.0.0.0

RUN addgroup -S agento && adduser -S -G agento agento

COPY --from=prod-deps /app/node_modules ./node_modules
# The compiled build is the app root: AdonisJS resolves `storage/` from the
# app root and the Vite manifest from the working directory, so both must
# be /app (where the storage volume is mounted). `build/` ships its own
# package.json.
COPY --from=app-build /app/build ./

RUN mkdir -p /app/storage && chown -R agento:agento /app

USER agento
EXPOSE 3333

HEALTHCHECK --interval=30s --timeout=5s --start-period=20s --retries=3 \
  CMD node -e "fetch('http://127.0.0.1:' + (process.env.PORT || 3333) + '/health').then(r => process.exit(r.ok ? 0 : 1)).catch(() => process.exit(1))"

CMD ["node", "bin/server.js"]
