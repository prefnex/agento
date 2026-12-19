/**
 * Worker↔executor transport seam (T305 EX-12/EX-18/EX-19, K068-Q1=A):
 * exec requests ride the dedicated exec Redis (`EXEC_REDIS_URL`) only —
 * the executor never holds main-Redis credentials, so a breached
 * container can neither read nor forge other system jobs. This abstract
 * class is the container token (ARC-21); the production implementation
 * is BullMQ-backed under `app/integrations/queue`, and tests substitute
 * a fake executor.
 *
 * A request carries a unique id, the tool name, validated arguments, a
 * deadline, a network allowlist, and at most a credential *reference*
 * (EX-18: never a secret value). The executor answers with one result
 * record per request id; the same request id is never executed twice
 * (EX-19) — the transport refuses a duplicate enqueue and reports the
 * already-recorded outcome instead.
 */

export interface ExecRequest {
  /** Unique per dispatch; colon-free so the BullMQ job id built from it stays valid. */
  requestId: string
  toolName: string
  /** Already validated by the worker (ARC-42) before dispatch. */
  args: Record<string, unknown>
  /** Hard deadline for the executor-side work, in milliseconds. */
  deadlineMs: number
  /** EX-14: the only hosts/IPs the execution may reach; empty = no network. */
  networkAllowlist: string[]
  /** EX-15/EX-18: credential id only — the value never enters the job. */
  credentialRef?: string
}

/**
 * One executor result record. `succeeded` carries the tool result;
 * `failed` is a definite tool-side failure (the action did not
 * complete); `rejected` means the executor refused the request before
 * execution (e.g. network allowlist) so nothing ran; `unavailable`
 * means the executor could not run anything (no Docker) and nothing
 * ran; `duplicate` means this request id was already executed or is
 * in flight, so it was refused without running again (EX-19);
 * `indeterminate` means execution STARTED but the outcome could not
 * be determined (post-start container/transport failure, K068-R1) —
 * the action may have happened, so callers map it to the honest
 * `unknown` outcome and never retry it. The dispatcher also treats
 * legacy `failed` records carrying post-start error codes
 * (`exec_deadline_exceeded`, `exec_container_failed`,
 * `invalid_tool_output`) as indeterminate (K068-R2).
 */
export type ExecRecordStatus =
  'succeeded' | 'failed' | 'rejected' | 'unavailable' | 'duplicate' | 'indeterminate'

export interface ExecRecord {
  requestId: string
  status: ExecRecordStatus
  result?: unknown
  /** Generic error code only — never internal messages or payloads. */
  error?: string
}

/** Deterministic BullMQ job id for one exec request (3-part colon form BullMQ accepts). */
export function execJobId(requestId: string): string {
  return `exec:request:${requestId}`
}

/** A request id safe to embed in a BullMQ job id (no colons, bounded). */
export function isValidExecRequestId(requestId: string): boolean {
  return /^[A-Za-z0-9][A-Za-z0-9_-]{0,127}$/.test(requestId)
}

/**
 * Raised by a transport when the exec queue cannot accept work at all
 * (unconfigured `EXEC_REDIS_URL`, Redis unreachable). Nothing was
 * enqueued, so nothing ran — callers map it to the honest
 * `unavailable` outcome and never fall back to inline execution.
 */
export class ExecTransportUnavailableError extends Error {
  constructor(message = 'exec transport unavailable') {
    super(message)
    this.name = 'ExecTransportUnavailableError'
  }
}

export abstract class ExecTransport {
  /**
   * Enqueues one exec request. Implementations must use attempts=1
   * semantics: an exec job is never blindly retried (EX-19).
   *
   * @throws ExecTransportUnavailableError when the queue is unconfigured
   *   or unreachable (nothing enqueued, nothing ran).
   */
  abstract enqueue(request: ExecRequest): Promise<void>

  /**
   * Whether a job for this request id already exists on the exec queue
   * (waiting, active, completed, or failed). Used to refuse duplicate
   * dispatch before enqueueing (EX-19).
   */
  abstract hasRequest(requestId: string): Promise<boolean>

  /**
   * Waits up to `timeoutMs` for the executor's result record for this
   * request id. Resolves `null` on timeout/lost result — the caller
   * maps that to the honest `unknown` outcome and never re-executes.
   */
  abstract awaitResult(requestId: string, timeoutMs: number): Promise<ExecRecord | null>

  /** Releases connections. Safe to call when never used. */
  abstract close(): Promise<void>
}
