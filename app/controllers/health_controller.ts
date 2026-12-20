import db from '@adonisjs/lucid/services/db'
import redis from '@adonisjs/redis/services/main'
import type { HttpContext } from '@adonisjs/core/http'

const PROBE_TIMEOUT_MS = 1_500

export interface HealthProbes {
  pingPostgres(): Promise<void>
  pingRedis(): Promise<void>
}

export interface HealthReport {
  status: 'ok' | 'degraded'
  checks: {
    postgres: 'ok' | 'error'
    redis: 'ok' | 'error'
  }
}

function withTimeout<T>(promise: Promise<T>, ms: number): Promise<T> {
  const { promise: timeout, reject } = Promise.withResolvers<never>()
  const timer = setTimeout(() => reject(new Error('health probe timed out')), ms)
  timer.unref?.()
  return Promise.race([promise, timeout]).finally(() => clearTimeout(timer))
}

const defaultProbes: HealthProbes = {
  async pingPostgres() {
    await db.connection().rawQuery('SELECT 1')
  },
  async pingRedis() {
    await redis.connection().ioConnection.ping()
  },
}

/**
 * Run the PostgreSQL and Redis liveness checks without leaking any
 * connection strings, credentials, or internal error details (OPS-07, OPS-12).
 */
export async function runHealthChecks(probes: HealthProbes = defaultProbes): Promise<HealthReport> {
  const [pgResult, redisResult] = await Promise.allSettled([
    withTimeout(probes.pingPostgres(), PROBE_TIMEOUT_MS),
    withTimeout(probes.pingRedis(), PROBE_TIMEOUT_MS),
  ])

  const postgres = pgResult.status === 'fulfilled' ? 'ok' : 'error'
  const redisStatus = redisResult.status === 'fulfilled' ? 'ok' : 'error'

  return {
    status: postgres === 'ok' && redisStatus === 'ok' ? 'ok' : 'degraded',
    checks: {
      postgres,
      redis: redisStatus,
    },
  }
}

export default class HealthController {
  /**
   * Unauthenticated machine health endpoint for Docker, systemd,
   * reverse proxies, and `install.sh` (OPS-07).
   */
  async index({ response }: HttpContext) {
    const report = await runHealthChecks()
    return response.status(report.status === 'ok' ? 200 : 503).json(report)
  }
}
