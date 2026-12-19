import { inject } from '@adonisjs/core'
import db from '@adonisjs/lucid/services/db'
import {
  ExecTransport,
  ExecTransportUnavailableError,
  isValidExecRequestId,
  type ExecRecord,
} from '#contracts/exec_transport'
import type { Actor } from '#services/actor'
import ActivityService from '#services/activity/activity_service'
import ExecSettingsService from '#services/settings/exec_settings_service'

/**
 * Worker-side isolated dispatcher (EX-02/EX-15/EX-19): the single
 * seam every `isolated` tool execution passes through. It builds the
 * exec request (never secret values — a credential-needing isolated
 * tool prepares/sends itself in the worker per EX-15's second option
 * and the executor only processes payload), enqueues it on the
 * dedicated exec queue, and awaits the executor's result record.
 *
 * The caller owns the step lifecycle: the step is marked `executing`
 * (and its idempotency key committed) BEFORE dispatch, exactly like
 * an inline tool (AG-14). One dispatch per request id, ever: a
 * duplicate request id is refused without enqueueing, and a
 * timeout/lost result maps to the honest `unknown` outcome — never a
 * blind retry (K053/K040 semantics). Definite failures and
 * executor-unavailable refusals (nothing ran) stay retryable by the
 * caller like an inline tool error.
 *
 * Concurrency is capped per process by the `exec_max_concurrent`
 * instance setting (EX-16 seam); the deadline comes from
 * `exec_timeout_seconds`, bounded by any tighter caller deadline.
 * There is no inline fallback, ever: when the exec transport is
 * unconfigured or unreachable the outcome is `unavailable`.
 */

export interface ExecDispatchInput {
  requestId: string
  toolName: string
  /** Already validated by the caller (ARC-42) before dispatch. */
  args: Record<string, unknown>
  /** EX-14 allowlist; defaults to no network access. */
  networkAllowlist?: readonly string[]
  /** EX-15/EX-18: credential id only, never the value. */
  credentialRef?: string
  /** Tighter caller deadline in ms; the instance timeout is the ceiling. */
  deadlineMs?: number
  /** Optional actor for the activity-log entry (request id + tool name, no payloads). */
  actor?: Actor
  taskId?: string
}

export type ExecDispatchOutcome =
  | { status: 'succeeded'; requestId: string; result: unknown }
  | { status: 'failed'; requestId: string; error: string }
  | { status: 'rejected'; requestId: string; error: string }
  | { status: 'unavailable'; requestId: string; error: string }
  | { status: 'unknown'; requestId: string; error: string }
  | { status: 'duplicate'; requestId: string; error: string }

const UNKNOWN_TIMEOUT_ERROR = 'exec_result_timeout'
const UNKNOWN_LOST_ERROR = 'exec_result_lost'
const DUPLICATE_ERROR = 'duplicate_exec_request'

/**
 * Post-start failure codes (K068-R2): a `failed` record carrying one
 * of these actually started executing, so its outcome is
 * indeterminate — callers map it to `unknown` and never retry.
 * Definite tool failures carry their own codes and stay `failed`.
 */
export const INDETERMINATE_EXEC_ERRORS: Record<string, true> = {
  exec_deadline_exceeded: true,
  exec_container_failed: true,
  invalid_tool_output: true,
}

/** Maps one executor result record to a dispatch outcome. */
export function outcomeFromRecord(record: ExecRecord): ExecDispatchOutcome {
  switch (record.status) {
    case 'succeeded':
      return { status: 'succeeded', requestId: record.requestId, result: record.result }
    case 'unavailable':
      return {
        status: 'unavailable',
        requestId: record.requestId,
        error: record.error ?? 'executor_unavailable',
      }
    case 'duplicate':
      return { status: 'duplicate', requestId: record.requestId, error: DUPLICATE_ERROR }
    case 'indeterminate':
      // K068-R1: execution started but the outcome is unknowable.
      return {
        status: 'unknown',
        requestId: record.requestId,
        error: record.error ?? 'exec_indeterminate',
      }
    case 'rejected':
      // Refused before execution (e.g. network allowlist): definite,
      // nothing ran — callers fail the step WITHOUT burning retries
      // (K068-R2), unlike a retryable definite tool failure.
      return {
        status: 'rejected',
        requestId: record.requestId,
        error: record.error ?? 'exec_request_rejected',
      }
    case 'failed': {
      const error = record.error ?? 'exec_tool_failed'
      if (INDETERMINATE_EXEC_ERRORS[error] === true) {
        return { status: 'unknown', requestId: record.requestId, error }
      }
      return { status: 'failed', requestId: record.requestId, error }
    }
  }
}

@inject()
export default class ExecDispatcherService {
  /** Request ids this process has dispatched (EX-19 in-process dedupe). */
  private dispatched = new Set<string>()
  /** In-flight dispatch count against the concurrency cap (EX-16). */
  private inFlight = 0
  private waiters: Array<() => void> = []

  constructor(
    private transport: ExecTransport,
    private settings: ExecSettingsService,
    private activity: ActivityService
  ) {}

  /**
   * Test seam (precedent): swap the transport, returns a restore fn.
   * Production construction via the container never calls this.
   */
  setTransportForTesting(transport: ExecTransport): () => void {
    const previous = this.transport
    this.transport = transport
    return () => {
      this.transport = previous
    }
  }

  async dispatch(input: ExecDispatchInput): Promise<ExecDispatchOutcome> {
    const { requestId } = input
    if (!isValidExecRequestId(requestId)) {
      return { status: 'failed', requestId, error: 'invalid_exec_request_id' }
    }
    if (this.dispatched.has(requestId)) {
      return { status: 'duplicate', requestId, error: DUPLICATE_ERROR }
    }

    const settings = await this.settings.getSettings()
    const deadlineMs = Math.min(
      settings.timeoutMs,
      input.deadlineMs !== undefined && input.deadlineMs > 0 ? input.deadlineMs : settings.timeoutMs
    )
    const startedAt = Date.now()

    // Concurrency cap (EX-16 seam): wait for a permit inside the same
    // deadline. Nothing has been enqueued yet, so a wait that outlives
    // the deadline is a definite `unavailable`, never `unknown`.
    const acquired = await this.acquirePermit(settings.maxConcurrent, deadlineMs)
    if (!acquired) {
      return { status: 'unavailable', requestId, error: 'exec_concurrency_timeout' }
    }

    try {
      // Cross-process dedupe (EX-19): a job for this request id
      // already on the dedicated queue means this id was dispatched
      // before (possibly by another worker) — refuse, never re-run.
      let alreadyQueued: boolean
      try {
        alreadyQueued = await this.transport.hasRequest(requestId)
      } catch (error) {
        if (error instanceof ExecTransportUnavailableError) {
          return { status: 'unavailable', requestId, error: error.message }
        }
        throw error
      }
      if (alreadyQueued || this.dispatched.has(requestId)) {
        return { status: 'duplicate', requestId, error: DUPLICATE_ERROR }
      }
      this.dispatched.add(requestId)

      if (input.actor) {
        await db.transaction(async (trx) => {
          await this.activity.append(
            input.actor as Actor,
            {
              action: 'exec.dispatch',
              decisionSource: 'automatic',
              result: 'success',
              service: input.toolName,
              taskId: input.taskId ?? null,
              params: { requestId, tool: input.toolName },
            },
            trx
          )
        })
      }

      try {
        await this.transport.enqueue({
          requestId,
          toolName: input.toolName,
          args: input.args,
          deadlineMs,
          networkAllowlist: [...(input.networkAllowlist ?? [])],
          credentialRef: input.credentialRef,
        })
      } catch (error) {
        // K068-R5: an enqueue can fail AFTER the job landed (e.g. the
        // reply was lost). Only claim `unavailable` when nothing
        // landed; if the job is on the queue — or the check itself
        // fails, so landing cannot be ruled out — fall through to
        // awaitResult: the deadline then yields the honest `unknown`
        // instead of a false refusal. Never dispatch a second time.
        let landed = false
        let checkFailed = false
        try {
          landed = await this.transport.hasRequest(requestId)
        } catch {
          checkFailed = true
        }
        if (!landed && !checkFailed) {
          if (error instanceof ExecTransportUnavailableError) {
            return { status: 'unavailable', requestId, error: error.message }
          }
          throw error
        }
      }

      const remainingMs = Math.max(0, deadlineMs - (Date.now() - startedAt))
      let record: ExecRecord | null
      try {
        record = await this.transport.awaitResult(requestId, remainingMs)
      } catch (error) {
        if (error instanceof ExecTransportUnavailableError) {
          // Enqueued but the result channel died: the tool may have
          // run — honest unknown, never a retry.
          return { status: 'unknown', requestId, error: UNKNOWN_LOST_ERROR }
        }
        throw error
      }
      if (record === null) {
        return { status: 'unknown', requestId, error: UNKNOWN_TIMEOUT_ERROR }
      }
      return outcomeFromRecord(record)
    } finally {
      this.releasePermit()
    }
  }

  /** Waits for a concurrency permit; resolves false when the deadline passes first. */
  private async acquirePermit(maxConcurrent: number, deadlineMs: number): Promise<boolean> {
    if (this.inFlight < maxConcurrent) {
      this.inFlight++
      return true
    }
    const { promise: wait, resolve: wake } = Promise.withResolvers<void>()
    this.waiters.push(wake)
    const { promise: timedOut, resolve: expire } = Promise.withResolvers<boolean>()
    const timer = setTimeout(() => expire(false), deadlineMs)
    try {
      const granted = await Promise.race([wait.then(() => true as const), timedOut])
      if (!granted) {
        this.waiters = this.waiters.filter((waiter) => waiter !== wake)
        return false
      }
      // releasePermit handed its permit directly to this waiter
      // (inFlight unchanged); the deadline race above already lost
      // whenever the timer fired first.
      return true
    } finally {
      clearTimeout(timer)
    }
  }

  private releasePermit(): void {
    const next = this.waiters.shift()
    if (next) {
      // Hand the permit directly to the next waiter (inFlight unchanged).
      next()
      return
    }
    this.inFlight = Math.max(0, this.inFlight - 1)
  }
}
