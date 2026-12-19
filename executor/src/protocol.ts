/**
 * Executor wire protocol (EX-12/EX-18/EX-19) — the shape shared with
 * the core worker's dispatcher. The executor is a standalone service
 * (EX-10) and imports no core code, so this contract is duplicated
 * here deliberately; keep it in sync with
 * `core/app/contracts/exec_transport.ts` and
 * `core/app/jobs/execution/exec_request_job.ts`.
 *
 * Requests arrive as BullMQ jobs named `exec.request` on queue
 * `exec`, stamped `{ v: 1, data: <ExecRequest> }` (QL-24). The
 * handler returns one {@link ExecResultRecord} as the job's return
 * value; the dispatcher polls it. A request id is executed at most
 * once (EX-19): a repeat delivery returns `duplicate` without
 * running anything. No secret values ever appear in a request —
 * `credentialRef` is an id only (EX-18).
 */

export interface ExecRequest {
  requestId: string
  toolName: string
  args: Record<string, unknown>
  deadlineMs: number
  networkAllowlist: string[]
  credentialRef?: string
}

export type ExecResultStatus =
  'succeeded' | 'failed' | 'rejected' | 'unavailable' | 'duplicate' | 'indeterminate'

export interface ExecResultRecord {
  requestId: string
  status: ExecResultStatus
  result?: unknown
  /** Generic error code only — never internal messages or payloads. */
  error?: string
}

export const EXEC_JOB_NAME = 'exec.request'
export const EXEC_WIRE_VERSION = 1

const REQUEST_ID_PATTERN = /^[A-Za-z0-9][A-Za-z0-9_-]{0,127}$/

function isPlainRecord(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === 'object' && !Array.isArray(value)
}

/**
 * Validates one BullMQ job payload (`{ v, data }`) into an
 * {@link ExecRequest}. Returns null for anything malformed — the
 * handler turns that into a permanently failed job (nothing ran).
 */
export function parseExecJobPayload(jobData: unknown): ExecRequest | null {
  if (!isPlainRecord(jobData) || jobData.v !== EXEC_WIRE_VERSION || !isPlainRecord(jobData.data)) {
    return null
  }
  const data = jobData.data
  if (typeof data.requestId !== 'string' || !REQUEST_ID_PATTERN.test(data.requestId)) {
    return null
  }
  if (
    typeof data.toolName !== 'string' ||
    data.toolName.length === 0 ||
    data.toolName.length > 200
  ) {
    return null
  }
  if (!isPlainRecord(data.args)) {
    return null
  }
  if (
    typeof data.deadlineMs !== 'number' ||
    !Number.isInteger(data.deadlineMs) ||
    data.deadlineMs < 1 ||
    data.deadlineMs > 600_000
  ) {
    return null
  }
  if (
    !Array.isArray(data.networkAllowlist) ||
    !data.networkAllowlist.every((entry) => typeof entry === 'string')
  ) {
    return null
  }
  if (data.credentialRef !== undefined && typeof data.credentialRef !== 'string') {
    return null
  }
  return {
    requestId: data.requestId,
    toolName: data.toolName,
    args: data.args,
    deadlineMs: data.deadlineMs,
    networkAllowlist: data.networkAllowlist,
    credentialRef: data.credentialRef,
  }
}
