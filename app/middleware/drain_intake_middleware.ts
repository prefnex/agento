import type { HttpContext } from '@adonisjs/core/http'
import type { NextFn } from '@adonisjs/core/types/http'
import { processRuntime } from '#services/system/process_runtime_service'

/**
 * Machine probes that must keep answering while the process drains, so
 * the load balancer can observe the transition and liveness monitoring
 * (`/health`, OPS-07) is unaffected (SO-13).
 */
const PROBE_PATHS = new Set(['/health', '/ready'])

/**
 * Intake gate for a draining process (SO-13, SCL-05, OPS-21): once
 * draining begins, new HTTP work is refused with `503` immediately,
 * while requests already in hand run to completion untouched. Every
 * admitted request is tracked so shutdown can wait for the in-flight
 * set to empty before the process exits.
 */
export default class DrainIntakeMiddleware {
  async handle(ctx: HttpContext, next: NextFn) {
    if (PROBE_PATHS.has(ctx.request.url().split('?')[0])) {
      return next()
    }

    if (!processRuntime.acceptsIntake()) {
      return ctx.response.status(503).json({ status: 'draining', ready: false })
    }

    const release = processRuntime.trackRequest()
    try {
      return await next()
    } finally {
      release()
    }
  }
}
