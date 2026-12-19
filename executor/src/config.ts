/**
 * Executor configuration (EX-11): the executor process holds NO
 * Postgres connection, NO master key, and NO application env beyond
 * its own executor variables. `loadExecutorConfig` therefore refuses
 * to start when a forbidden app variable is present in the
 * environment (fail closed, names only — values are never read or
 * logged), and reads only the EXEC_* allowlist below.
 *
 * Allowed variables:
 * - EXEC_REDIS_URL (required): dedicated exec Redis (EX-12). The
 *   executor never holds main-Redis credentials.
 * - EXEC_QUEUE_NAME (default `exec`)
 * - EXEC_CONCURRENCY (default 2): BullMQ worker concurrency.
 * - EXEC_TOOL_IMAGE (default `agento-executor:latest`): image the
 *   ephemeral tool containers run from.
 * - EXEC_DOCKER_SOCKET (default platform Docker socket/named pipe)
 * - EXEC_DOCKER_NETWORK (optional): Docker network to attach tool
 *   containers to when a request carries a network allowlist.
 *   Unset = no network (`NetworkMode: none`).
 * - EXEC_CONTAINER_CPU_NANOS (default 1 CPU), EXEC_CONTAINER_MEMORY_BYTES
 *   (default 256 MiB): per-container limits (EX-13).
 * - EXEC_DEDUPE_TTL_SECONDS (default 3600): how long a seen request
 *   id is remembered in Redis (EX-19).
 * - LOG_LEVEL (default `info`)
 */

export class ExecutorConfigError extends Error {
  constructor(message: string) {
    super(message)
    this.name = 'ExecutorConfigError'
  }
}

/**
 * App variables the executor must never hold (EX-11). Prefixes cover
 * the families; exact names cover singletons. Only NAMES are ever
 * inspected — a value is never read, logged, or forwarded.
 */
const FORBIDDEN_PREFIXES = ['DB_', 'MASTER_KEY', 'APP_', 'REDIS_', 'SESSION_', 'MAIL_']
const FORBIDDEN_NAMES: Record<string, true> = {
  PRIVATE_KEY: true,
  ENCRYPTION_KEY: true,
  TELEGRAM_BOT_TOKEN: true,
  TELEGRAM_WEBHOOK_SECRET: true,
  GOOGLE_OAUTH_CLIENT_SECRET: true,
}

export function findForbiddenEnvNames(env: Record<string, string | undefined>): string[] {
  return Object.keys(env)
    .filter((name) => {
      if (name.startsWith('EXEC_')) {
        return false
      }
      return (
        FORBIDDEN_PREFIXES.some((prefix) => name.startsWith(prefix)) ||
        FORBIDDEN_NAMES[name] === true
      )
    })
    .sort()
}

export interface ParsedRedisConnection {
  host: string
  port: number
  username?: string
  password?: string
  db: number
  /** True for `rediss://` URLs: the connection must use TLS. */
  tls: boolean
}

/**
 * Parses `EXEC_REDIS_URL` (`redis://[user[:password]@]host[:port][/db]`)
 * with the same semantics as the core worker's `parseExecRedisUrl`
 * (K068-R3 parity): username/password are percent-decoded and
 * `rediss:` sets the TLS flag. Throws {@link ExecutorConfigError} on
 * anything unparseable — fail closed at startup.
 */
export function parseRedisUrl(raw: string): ParsedRedisConnection {
  let url: URL
  try {
    url = new URL(raw.trim())
  } catch {
    throw new ExecutorConfigError('EXEC_REDIS_URL is not a valid URL')
  }
  if (url.protocol !== 'redis:' && url.protocol !== 'rediss:') {
    throw new ExecutorConfigError('EXEC_REDIS_URL must use the redis:// scheme')
  }
  if (!url.hostname) {
    throw new ExecutorConfigError('EXEC_REDIS_URL must include a host')
  }
  const db = url.pathname.length > 1 ? Number(url.pathname.slice(1)) : 0
  if (!Number.isInteger(db) || db < 0) {
    throw new ExecutorConfigError('EXEC_REDIS_URL db index must be a non-negative integer')
  }
  return {
    host: url.hostname,
    port: url.port ? Number(url.port) : 6379,
    username: url.username ? decodeURIComponent(url.username) : undefined,
    password: url.password ? decodeURIComponent(url.password) : undefined,
    db,
    tls: url.protocol === 'rediss:',
  }
}

export interface ExecutorConfig {
  redisUrl: string
  redisConnection: ParsedRedisConnection
  queueName: string
  concurrency: number
  toolImage: string
  dockerSocketPath: string
  dockerNetwork: string | undefined
  containerCpuNanos: number
  containerMemoryBytes: number
  dedupeTtlSeconds: number
  logLevel: string
}

function boundedInt(raw: string | undefined, fallback: number, min: number, max: number): number {
  if (raw === undefined) {
    return fallback
  }
  const value = Number(raw)
  return Number.isInteger(value) && value >= min && value <= max ? value : fallback
}

export function defaultDockerSocketPath(
  platform: string = process.platform,
  env: Record<string, string | undefined> = process.env
): string {
  if (env.EXEC_DOCKER_SOCKET) {
    return env.EXEC_DOCKER_SOCKET
  }
  return platform === 'win32' ? '//./pipe/docker_engine' : '/var/run/docker.sock'
}

export function loadExecutorConfig(
  env: Record<string, string | undefined> = process.env
): ExecutorConfig {
  const forbidden = findForbiddenEnvNames(env)
  if (forbidden.length > 0) {
    throw new ExecutorConfigError(
      `Refusing to start: the executor environment carries application variables it must never hold (EX-11): ${forbidden.join(', ')}`
    )
  }
  const redisUrl = env.EXEC_REDIS_URL
  if (!redisUrl) {
    throw new ExecutorConfigError('EXEC_REDIS_URL is required (dedicated exec Redis, EX-12)')
  }
  return {
    redisUrl,
    redisConnection: parseRedisUrl(redisUrl),
    queueName: env.EXEC_QUEUE_NAME?.trim() || 'exec',
    concurrency: boundedInt(env.EXEC_CONCURRENCY, 2, 1, 64),
    toolImage: env.EXEC_TOOL_IMAGE?.trim() || 'agento-executor:latest',
    dockerSocketPath: defaultDockerSocketPath(process.platform, env),
    dockerNetwork: env.EXEC_DOCKER_NETWORK?.trim() || undefined,
    containerCpuNanos: boundedInt(
      env.EXEC_CONTAINER_CPU_NANOS,
      1_000_000_000,
      100_000_000,
      16_000_000_000
    ),
    containerMemoryBytes: boundedInt(
      env.EXEC_CONTAINER_MEMORY_BYTES,
      256 * 1024 * 1024,
      16 * 1024 * 1024,
      8 * 1024 * 1024 * 1024
    ),
    dedupeTtlSeconds: boundedInt(env.EXEC_DEDUPE_TTL_SECONDS, 3600, 60, 86_400),
    logLevel: env.LOG_LEVEL?.trim() || 'info',
  }
}
