# Agento

**Agento** is an open-source Personal AI Agent (AGPL-3.0) built with AdonisJS 7, Inertia + React, PostgreSQL (`pgvector`), and Redis (`BullMQ`). Telegram is the first channel; the web dashboard manages chats, memory, encrypted file vault, goals, tasks, reminders, connectors, and instance settings.

> **Security notice (`OSS-08` / `OSS-09`):**
> The **first account registered** on a fresh Agento instance automatically becomes the `instance_admin` and **locks public registration** by default. Open your instance URL immediately after installation and create your admin account before exposing the URL to anyone else.

---

## Quick Install (Recommended)

Run the unified interactive installer on any Linux server (`Ubuntu`/`Debian`/`RHEL`/`Fedora`/`Rocky`, `amd64` or `arm64`):

```bash
curl -fsSL https://raw.githubusercontent.com/prefnex/agento/main/scripts/install.sh | sudo bash
```

The installer walks you through:

- **Docker Compose** (pulls pre-built images from `ghcr.io/prefnex/agento`) **or Manual (`systemd`)** (downloads the pre-built release tarball with zero compilation on your server).
- **Domain (`https://...`)** with automatic Caddy HTTPS + Telegram Webhook, **or No Domain (`http://IP:PORT`)** with automatic Telegram long polling (`TELEGRAM_POLLING=true`).
- **Optional Coolify coexistence** if `coolify-proxy` is already running on ports `80/443`.
- **Port conflict, local firewall (`ufw` / `firewalld` / `iptables`), and external reachability checks.**
- Installing the `agento` management CLI (`agento status`, `agento logs`, `agento update`, `agento doctor`).

---

## Manual Setup Options

### Option 1 — Docker Compose

```bash
git clone https://github.com/prefnex/agento.git
cd agento
cp .env.example .env
# Edit .env: set APP_KEY, DB_PASSWORD, APP_URL, KEY_PROVIDER, MASTER_KEY (or MASTER_KEY_PATH)

# With domain (automatic HTTPS via Caddy):
docker compose --profile domain up -d

# Without domain (direct HTTP IP:PORT):
docker compose up -d
```

Database migrations run automatically in the `migrate` service before `web` and `worker` start.

### Option 2 — Coolify (Optional 1-Click)

Coolify is **optional** and never required. If you already use Coolify, create a new **Docker Compose** resource pointing to `docker-compose.coolify.yml` in this repository. It uses internal `expose: ["3333"]` (no host port conflicts with `coolify-proxy`) and auto-generated `SERVICE_*` variables.

### Option 3 — Bare-Metal Linux (`systemd`)

Requirements: **Node 24**, **PostgreSQL 18 + pgvector**, **Redis** (`appendonly yes`, `maxmemory-policy noeviction`).

1. Download `agento-v0.1.0-beta.2-build.tar.gz` and `SHA256SUMS` from GitHub Releases.
2. Verify the checksum and extract to `/opt/agento/releases/<version>`, symlink `/opt/agento/current`.
3. Install production dependencies only (no build required on the server):
   ```bash
   cd /opt/agento/current && npm ci --omit=dev
   ```
4. Configure `/opt/agento/shared/.env` and generate the master key outside the app directory:
   ```bash
   node build/ace.js master-key:generate --path /opt/agento/shared/master.key
   ```
5. Run migrations:
   ```bash
   node build/ace.js migration:run --force
   ```
6. Install the unit files from `deploy/systemd/` (`agento-web.service`, `agento-worker.service`, and optionally `agento-executor.service`), then enable and start them. Put Caddy (`deploy/Caddyfile`) or Nginx in front for HTTPS.

> **Reverse proxy note (live chat updates):** the site and the app stream assistant replies over Server-Sent Events (`text/event-stream`, T108). Your proxy must **not** compress that content type (disable gzip/brotli for `text/event-stream`, e.g. Nginx `gzip off` on the location or a `Cache-Control: no-transform` pass-through) and should allow long-lived connections to `/__transmit/*` and `/api/v1/live` — otherwise replies still arrive, just whole rather than streaming.
>
> **Voice conversations** use a WebSocket on `/voice/live`: the proxy must pass its upgrade (Caddy and Traefik do; Nginx needs `proxy_http_version 1.1` with the `Upgrade` and `Connection` headers) and keep the `Origin` header as it is.

---

## Using Without a Domain (`http://IP:PORT`)

- **Session cookies:** In production, `cookie.secure` automatically derives from `APP_URL` (`https://` → `true`, `http://` → `false`). You can override explicitly with `SESSION_SECURE_COOKIE`.
- **Telegram:** Telegram webhooks require HTTPS. Set `TELEGRAM_POLLING=true` when running without a domain so your bot works immediately via long polling.
- **Passkeys (WebAuthn):** Browsers require HTTPS (or `localhost`) for Passkeys; use a domain with TLS to enable Passkeys.

---

## Health Check & Upgrading

- **Health endpoint:** `GET /health` verifies PostgreSQL and Redis reachability (`200` when healthy, `503` when degraded).
- **Readiness endpoint:** `GET /ready` returns `200` only while the process accepts new work; a draining process (after SIGTERM) answers `503` so load balancers stop routing to it, while in-flight requests finish and `/health` keeps answering.
- **Upgrading (with the installer CLI):**
  ```bash
  sudo agento update
  ```
- **Diagnostics:**
  ```bash
  sudo agento status
  sudo agento doctor
  sudo agento logs web
  ```

---

## Key Environment Variables

| Variable                                                            | Description                                                                            |
| ------------------------------------------------------------------- | -------------------------------------------------------------------------------------- |
| `APP_KEY`                                                           | AdonisJS encryption key (`node ace generate:key`)                                      |
| `APP_URL`                                                           | Public URL of this instance (`https://example.com` or `http://IP:3333`)                |
| `SESSION_SECURE_COOKIE`                                             | Optional override for session cookie `secure` flag (derived from `APP_URL` when unset) |
| `DB_HOST`, `DB_PORT`, `DB_USER`, `DB_PASSWORD`, `DB_DATABASE`       | PostgreSQL connection (`pgvector` required)                                            |
| `REDIS_HOST`, `REDIS_PORT`, `REDIS_PASSWORD`, `REDIS_DB`            | Queue Redis (`maxmemory-policy noeviction`, AOF enabled)                               |
| `EXEC_REDIS_URL`                                                    | Optional dedicated Redis URL for isolated tool execution                               |
| `KEY_PROVIDER`, `MASTER_KEY_PATH`, `MASTER_KEY`                     | Master key provider (`file` or `env`)                                                  |
| `TELEGRAM_BOT_TOKEN`, `TELEGRAM_WEBHOOK_SECRET`, `TELEGRAM_POLLING` | Telegram bot credentials and webhook/polling mode                                      |
| `UPDATE_CHECK_ENABLED`                                              | Set `false` to disable background GitHub Releases update check (zero telemetry)        |

See [`.env.example`](.env.example) for the complete list.

---

## License

Agento is open source under the **GNU Affero General Public License v3.0 (`AGPL-3.0-only`)**.
