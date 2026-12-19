import type { SeenStore } from './dedupe.js'
import { validateNetworkAllowlist, type HostnameLookupFn } from './network.js'
import {
  parseExecJobPayload,
  EXEC_JOB_NAME,
  type ExecRequest,
  type ExecResultRecord,
} from './protocol.js'
import type { ContainerRunner } from './runner.js'

/**
 * The exec job handler (EX-13/EX-14/EX-19): parse + validate the wire
 * request, claim the request id in the dedupe store (a repeat returns
 * `duplicate` without running anything), refuse internal/private
 * network targets, then run the request in an ephemeral container.
 * Tool failures, refusals, and Docker unavailability all come back as
 * result records — the handler throws only for malformed jobs, which
 * BullMQ then fails permanently (attempts=1, nothing ran).
 */

export interface ExecHandlerDeps {
  runner: ContainerRunner
  seen: SeenStore
  lookupFn?: HostnameLookupFn
  /** Observability hook: request id + tool name only, never payloads. */
  log?: (event: string, requestId: string, toolName: string) => void
}

export function createExecHandler(
  deps: ExecHandlerDeps
): (job: { name: string; data: unknown }) => Promise<ExecResultRecord> {
  return async (job) => {
    if (job.name !== EXEC_JOB_NAME) {
      throw new Error(`unknown exec job "${job.name}"`)
    }
    const request: ExecRequest | null = parseExecJobPayload(job.data)
    if (!request) {
      throw new Error('malformed exec job payload')
    }

    deps.log?.('exec.received', request.requestId, request.toolName)

    const claimed = await deps.seen.claim(request.requestId)
    if (!claimed) {
      deps.log?.('exec.duplicate', request.requestId, request.toolName)
      return { requestId: request.requestId, status: 'duplicate', error: 'duplicate_request' }
    }

    const refusal = await validateNetworkAllowlist(request.networkAllowlist, deps.lookupFn)
    if (refusal) {
      deps.log?.('exec.rejected', request.requestId, request.toolName)
      return { requestId: request.requestId, status: 'rejected', error: refusal }
    }

    const outcome = await deps.runner.run(request)
    deps.log?.(`exec.${outcome.status}`, request.requestId, request.toolName)
    if (outcome.status === 'succeeded') {
      return { requestId: request.requestId, status: 'succeeded', result: outcome.result }
    }
    return {
      requestId: request.requestId,
      status: outcome.status,
      error: outcome.error ?? 'executor_unavailable',
    }
  }
}
