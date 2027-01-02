/*
|--------------------------------------------------------------------------
| Environment variables service
|--------------------------------------------------------------------------
|
| The `Env.create` method creates an instance of the Env service. The
| service validates the environment variables and also cast values
| to JavaScript data types.
|
*/

import { Env } from '@adonisjs/core/env'

export default await Env.create(new URL('../', import.meta.url), {
  // Node
  NODE_ENV: Env.schema.enum(['development', 'production', 'test'] as const),
  PORT: Env.schema.number(),
  HOST: Env.schema.string({ format: 'host' }),
  LOG_LEVEL: Env.schema.string(),

  // App
  APP_KEY: Env.schema.secret(),
  APP_URL: Env.schema.string({ format: 'url', tld: false }),

  // Session
  SESSION_DRIVER: Env.schema.enum(['cookie', 'memory', 'database'] as const),
  // Explicit override for session cookie `secure` flag (IAM-01). When unset,
  // production derives it from whether APP_URL uses `https://` so plain
  // `http://IP:PORT` self-hosted installs can sign in.
  SESSION_SECURE_COOKIE: Env.schema.boolean.optional(),

  // Database
  DB_HOST: Env.schema.string({ format: 'host' }),
  DB_PORT: Env.schema.number(),
  DB_USER: Env.schema.string(),
  DB_PASSWORD: Env.schema.string.optional(),
  DB_DATABASE: Env.schema.string(),

  // Process role and graceful drain (SO-01, SO-13). PROCESS_ROLE unset
  // means web; DRAIN_TIMEOUT_MS bounds how long SIGTERM waits for
  // in-flight HTTP/queue work before the process exits anyway (OPS-21).
  PROCESS_ROLE: Env.schema.enum.optional(['web', 'worker', 'all'] as const),
  DRAIN_TIMEOUT_MS: Env.schema.number.optional(),

  // Trusted reverse proxies (SO-11): comma-separated proxy addresses or
  // ranges whose X-Forwarded-For/Proto headers the app believes. Unset
  // trusts nobody, so a direct client cannot spoof its address.
  TRUSTED_PROXIES: Env.schema.string.optional(),

  // Queue (Redis)
  REDIS_HOST: Env.schema.string({ format: 'host' }),
  REDIS_PORT: Env.schema.number(),
  REDIS_PASSWORD: Env.schema.secret.optional(),
  REDIS_DB: Env.schema.number(),
  // BullMQ key prefix (SO-40). Unset keeps the long-standing `bull`
  // prefix so already-queued work stays reachable across a rolling
  // deploy; set `{agento}` (cluster hash tag) only when the queue
  // drains empty, or every peer switches together.
  QUEUE_PREFIX: Env.schema.string.optional(),
  WORKER_QUEUES: Env.schema.string.optional(),

  // Dedicated exec Redis (K068-Q1=A, EX-12): the isolated-execution
  // queue lives on a separate Redis instance/ACL from the main one.
  // Optional so installs without isolated tools boot unchanged;
  // isolated dispatch fails closed (unavailable) while unset.
  EXEC_REDIS_URL: Env.schema.secret.optional(),

  // Rate limiting store (IAM-20). Defaults to the Redis store in
  // config/limiter.ts when unset.
  LIMITER_STORE: Env.schema.enum.optional(['redis', 'memory'] as const),

  // Offline GeoIP database (IAM-16): local DB-IP Lite City MMDB path.
  // Defaults to storage/geoip/dbip-city-lite.mmdb when unset.
  DBIP_MMDB_PATH: Env.schema.string.optional(),

  // Mandatory 2FA enforcement (ACC-08): enforced by default. Set to
  // `false` in development to bypass the mandatory funnel and the
  // disable lockout (e.g. local testing without an authenticator app).
  TWO_FACTOR_MANDATE_ENABLED: Env.schema.boolean.optional(),

  // Keys (encryption root). KEY_PROVIDER defaults to `file` in config/keys.ts;
  // the chosen provider's setting is validated at boot by KeysProvider.
  KEY_PROVIDER: Env.schema.enum.optional(['file', 'env'] as const),
  MASTER_KEY_PATH: Env.schema.string.optional(),
  MASTER_KEY: Env.schema.secret.optional(),

  // Extensions: comma-separated list of extension package specifiers (EXT-20).
  EXTENSIONS: Env.schema.string.optional(),

  // System email (optional overrides; when MAIL_TRANSPORT and MAIL_FROM_ADDRESS
  // are set, environment variables win over instance_settings, EML-02).
  MAIL_TRANSPORT: Env.schema.enum.optional(['smtp', 'resend', 'brevo'] as const),
  MAIL_FROM_NAME: Env.schema.string.optional(),
  MAIL_FROM_ADDRESS: Env.schema.string.optional({ format: 'email' }),
  MAIL_HOST: Env.schema.string.optional({ format: 'host' }),
  MAIL_PORT: Env.schema.number.optional(),
  MAIL_SECURE: Env.schema.boolean.optional(),
  MAIL_USER: Env.schema.string.optional(),
  MAIL_BASE_URL: Env.schema.string.optional({ format: 'url', tld: false }),
  MAIL_SECRET: Env.schema.secret.optional(),

  // Telegram channel (CH-20..22). Optional so the app boots without a
  // bot; the webhook fails closed (503) while the secret is unset and
  // the grammY bot is only constructed when a token is present.
  TELEGRAM_BOT_TOKEN: Env.schema.secret.optional(),
  TELEGRAM_WEBHOOK_SECRET: Env.schema.secret.optional(),
  // Long polling instead of webhooks (CH-22, self-hosted without a domain).
  TELEGRAM_POLLING: Env.schema.boolean.optional(),
  // Bot username for the Settings deep link (`t.me/<name>?start=<code>`);
  // optional, the page falls back to generic instructions without it.
  TELEGRAM_BOT_USERNAME: Env.schema.string.optional(),

  // Google OAuth client for Drive location token refresh (K050,
  // FS-03). Instance config, optional: without it a Drive location
  // still works on a fresh access token but cannot refresh (typed
  // StorageAuthExpired). The per-user tokens themselves are
  // oauth user secrets (K041), never env values.
  GOOGLE_OAUTH_CLIENT_ID: Env.schema.string.optional(),
  GOOGLE_OAUTH_CLIENT_SECRET: Env.schema.secret.optional(),

  // Connector OAuth apps (K062, K062-Q1 A): env is the fallback
  // override when set; the instance-admin dashboard values win
  // otherwise. Optional so the app boots with no connector
  // configured — tiles then refuse to connect.
  GOOGLE_CLIENT_ID: Env.schema.string.optional(),
  GOOGLE_CLIENT_SECRET: Env.schema.secret.optional(),
  FACEBOOK_CLIENT_ID: Env.schema.string.optional(),
  FACEBOOK_CLIENT_SECRET: Env.schema.secret.optional(),
  NOTION_CLIENT_ID: Env.schema.string.optional(),
  NOTION_CLIENT_SECRET: Env.schema.secret.optional(),

  // Background release update check (K075, OSS-10, P011 zero telemetry).
  // Defaults to enabled (`true`) and `auto` channel when unset.
  UPDATE_CHECK_ENABLED: Env.schema.boolean.optional(),
  UPDATE_CHECK_CHANNEL: Env.schema.enum.optional(['auto', 'stable', 'beta'] as const),
})
