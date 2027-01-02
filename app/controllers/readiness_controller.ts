import type { HttpContext } from '@adonisjs/core/http'
import { runHealthChecks } from '#controllers/health_controller'
import { processRuntime } from '#services/system/process_runtime_service'

export interface ReadinessReport {
  status: 'ready' | 'draining' | 'not_ready'
  ready: boolean
  role: string
  acceptingIntake: boolean
  checks: {
    postgres: 'ok' | 'error'
    redis: 'ok' | 'error'
  }
}

/**
 * Readiness probe (SO-13, OPS-07), separate from `/health`: liveness
 * stays `ok` until the process actually exits, while readiness turns
 * `503` the moment draining begins so the load balancer stops routing
 * new work here (SCL-05). Unauthenticated machine endpoint; it exposes
 * readiness and the local role only — no credentials, connection
 * details, or role changes (T102).
 */
export default class ReadinessController {
  async index({ response }: HttpContext) {
    const health = await runHealthChecks()
    const state = processRuntime.snapshot()

    if (state.readiness === 'draining') {
      const report: ReadinessReport = {
        status: 'draining',
        ready: false,
        role: state.role,
        acceptingIntake: false,
        checks: health.checks,
      }
      return response.status(503).json(report)
    }
    const ready = health.status === 'ok'
    const report: ReadinessReport = {
      status: ready ? 'ready' : 'not_ready',
      ready,
      role: state.role,
      acceptingIntake: processRuntime.acceptsIntake(),
      checks: health.checks,
    }
    return response.status(ready ? 200 : 503).json(report)
  }
}
