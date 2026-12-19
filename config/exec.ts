import env from '#start/env'

/**
 * Dedicated exec Redis connection (K068-Q1=A, EX-12): the `exec` queue
 * lives on its own Redis instance/ACL, separate from the main Redis
 * the worker uses for every other queue. The executor holds only this
 * connection string — a breached executor container can neither read
 * nor forge other system jobs. In production this SHOULD be a separate
 * Redis instance (or an ACL-restricted user on a shared one) reached
 * solely via `EXEC_REDIS_URL`; for local tests the URL may point at a
 * spare DB index of the development instance.
 *
 * Unset means isolated execution is unavailable: dispatch fails closed
 * with the typed unavailable outcome and never degrades to in-process
 * execution.
 */

export interface ExecRedisConnection {
  host: string
  port: number
  username?: string
  password?: string
  db: number
  /** True for `rediss://` URLs: the connection must use TLS. */
  tls: boolean
}

/**
 * Parses `EXEC_REDIS_URL` (`redis://[:password@]host[:port][/db]`) into
 * ioredis connection options. Returns `undefined` when unset. A
 * non-Redis scheme or unparseable URL is a configuration error and
 * throws at boot rather than silently routing exec jobs elsewhere.
 */
export function parseExecRedisUrl(raw: string | undefined): ExecRedisConnection | undefined {
  if (!raw?.trim()) {
    return undefined
  }
  let url: URL
  try {
    url = new URL(raw.trim())
  } catch {
    throw new Error('EXEC_REDIS_URL is not a valid URL')
  }
  if (url.protocol !== 'redis:' && url.protocol !== 'rediss:') {
    throw new Error('EXEC_REDIS_URL must use the redis:// scheme')
  }
  if (!url.hostname) {
    throw new Error('EXEC_REDIS_URL must include a host')
  }
  const db = url.pathname.length > 1 ? Number(url.pathname.slice(1)) : 0
  if (!Number.isInteger(db) || db < 0) {
    throw new Error('EXEC_REDIS_URL db index must be a non-negative integer')
  }
  const port = url.port ? Number(url.port) : 6379
  return {
    host: url.hostname,
    port,
    username: url.username ? decodeURIComponent(url.username) : undefined,
    password: url.password ? decodeURIComponent(url.password) : undefined,
    db,
    tls: url.protocol === 'rediss:',
  }
}

const execRedisUrl = env.get('EXEC_REDIS_URL')

const execConfig = {
  /** Dedicated exec Redis (EX-12); undefined = isolated execution unavailable. */
  connection: parseExecRedisUrl(execRedisUrl ? execRedisUrl.release() : undefined),
}

export default execConfig
