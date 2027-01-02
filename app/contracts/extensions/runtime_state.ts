/**
 * Stable extension-point contract (EXT-19, EXT-30).
 *
 * Breaking changes to this contract are forbidden; add a new contract instead
 * and record every change in `CHANGELOG.md` (EXT-32).
 *
 * Exposes only this process's readiness and local role state: whether the
 * process still accepts new intake, whether it is draining in-flight work,
 * and which queues this process serves. It never exposes credentials,
 * connection details, or any way to change another process's state.
 */
export type ProcessRole = 'web' | 'worker' | 'all'

export type ProcessReadiness = 'accepting' | 'draining'

export interface RuntimeStateSnapshot {
  role: ProcessRole
  readiness: ProcessReadiness
  acceptingIntake: boolean
  activeRequests: number
  activeJobs: number
  queues: readonly string[]
  /**
   * True when session data lives in a shared store (encrypted cookie or
   * database), so any peer process can serve the same session without a
   * sticky session (SO-02). False for the in-process memory store.
   */
  sessionPortable: boolean
  /** ISO timestamp of when draining began; absent while accepting. */
  drainingSince?: string
}

export default abstract class RuntimeState {
  abstract getState(): Promise<RuntimeStateSnapshot>
  /** Stop accepting new intake; in-flight HTTP and queue work completes. */
  abstract beginDrain(): Promise<void>
}
