# Agento executor image (T305 EX-10): a separate image from the core
# app, built from the same core repo. Contains ONLY the standalone
# executor service plus the in-container tool script — no core app
# code, no Postgres client config, no master key material.
#
# Build:  docker build -t agento-executor:latest executor/
# Run:    docker run --rm \
#           -v /var/run/docker.sock:/var/run/docker.sock \
#           -e EXEC_REDIS_URL=redis://exec-redis:6379/0 \
#           agento-executor:latest
#
# The executor talks to Docker over the mounted socket to create the
# ephemeral per-request tool containers (EX-13); the same image tag
# doubles as the tool image (EXEC_TOOL_IMAGE defaults to it), with the
# container command overridden to the tool script. It needs NO other
# env: EXEC_* executor variables only (EX-11).

#
# BUILD_FROM picks where `dist/` comes from (K077, T700 OPS-29):
#   build    (default) compile from source in this context.
#   prebuilt the release workflow passes the `dist/` that verify-and-build
#            already compiled; the context is then `executor/` of the
#            unpacked release tarball.
ARG BUILD_FROM=build

FROM node:24-alpine AS build
WORKDIR /app
COPY package.json package-lock.json* ./
RUN npm ci --no-audit --no-fund
COPY tsconfig.json ./
COPY src ./src
RUN npm run build

FROM scratch AS prebuilt
COPY dist /app/dist

# Only the stage BUILD_FROM names is built; BuildKit skips the other one.
FROM ${BUILD_FROM} AS app-build

FROM node:24-alpine AS prod-deps
WORKDIR /app
COPY package.json package-lock.json* ./
RUN npm ci --omit=dev --no-audit --no-fund && npm cache clean --force

FROM node:24-alpine AS runtime
WORKDIR /app
ENV NODE_ENV=production
COPY --from=prod-deps /app/node_modules ./node_modules
COPY --from=app-build /app/dist ./dist
COPY tool ./tool
COPY package.json ./
RUN mkdir -p /executor-tool && cp tool/run.mjs /executor-tool/run.mjs
USER node
EXPOSE 0
CMD ["node", "dist/index.js"]
