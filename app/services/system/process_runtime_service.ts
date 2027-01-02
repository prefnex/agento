import type {
  ProcessReadiness,
  ProcessRole,
  RuntimeStateSnapshot,
} from '#contracts/extensions/runtime_state'

/**
 * Parse the `PROCESS_ROLE` environment value (SO-01). Unset serves the web
 * role; an unknown value is a boot error rather than a silent guess.
 */
export function parseProcessRole(raw: string | undefined): ProcessRole {
  if (!raw?.trim()) {
    return 'web'
  }
  const role = raw.trim()
  if (role === 'web' || role === 'worker' || role === 'all') {
    return role
  }
  throw new Error(`Unknown PROCESS_ROLE "${role}". Valid roles: web, worker, all`)
}

/**
 * Session portability (SO-02): cookie and database stores are shared by
 * every peer process, so no sticky session is required. The memory store
 * lives in one process only.
 */
export function isPortableSessionDriver(driver: string | undefined): boolean {
  return driver === 'cookie' || driver === 'database'
}

export interface ProcessRuntimeOptions {
  role?: ProcessRole
  queues?: readonly string[]
  sessionPortable?: boolean
}

/**
 * Local, per-process runtime state behind the readiness probe (SO-13,
 * OPS-07, OPS-21). Deliberately in-memory only: the drain decision is a
 * fact about this process, while the shared work itself lives in
 * Postgres, Redis, and the queue (SO-02). A draining process stops
 * accepting new intake (the load balancer stops routing to it once
 * `/ready` answers 503) while the HTTP requests and queue jobs already
 * in hand run to completion.
 */
export default class ProcessRuntimeService {
  private role: ProcessRole
  private queues: readonly string[]
  private sessionPortable: boolean
  private readiness: ProcessReadiness = 'accepting'
  private drainingSince: string | undefined
  private activeRequests = 0
  private activeJobs = 0
  private idleWaiters = new Set<(idle: boolean) => void>()

  constructor(options: ProcessRuntimeOptions = {}) {
    this.role = options.role ?? 'web'
    this.queues = options.queues ?? []
    this.sessionPortable = options.sessionPortable ?? true
  }

  configure(options: ProcessRuntimeOptions): void {
    if (options.role !== undefined) {
      this.role = options.role
    }
    if (options.queues !== undefined) {
      this.queues = options.queues
    }
    if (options.sessionPortable !== undefined) {
      this.sessionPortable = options.sessionPortable
    }
  }

  snapshot(): RuntimeStateSnapshot {
    return {
      role: this.role,
      readiness: this.readiness,
      acceptingIntake: this.readiness === 'accepting',
      activeRequests: this.activeRequests,
      activeJobs: this.activeJobs,
      queues: this.queues,
      sessionPortable: this.sessionPortable,
      ...(this.drainingSince !== undefined ? { drainingSince: this.drainingSince } : {}),
    }
  }

  isDraining(): boolean {
    return this.readiness === 'draining'
  }

  acceptsIntake(): boolean {
    return this.readiness === 'accepting'
  }

  /**
   * Enter drain: new intake is refused from this moment, work already in
   * hand is untouched (SO-13, OPS-21). Idempotent.
   */
  beginDrain(): void {
    if (this.readiness === 'draining') {
      return
    }
    this.readiness = 'draining'
    this.drainingSince = new Date().toISOString()
  }

  /** Track one in-flight HTTP request; call the returned release exactly once. */
  trackRequest(): () => void {
    return this.track(
      () => this.activeRequests++,
      () => this.activeRequests--
    )
  }

  /** Track one in-flight queue job; call the returned release exactly once. */
  trackJob(): () => void {
    return this.track(
      () => this.activeJobs++,
      () => this.activeJobs--
    )
  }

  /**
   * Resolve `true` once no HTTP request or queue job is in hand; resolve
   * `false` when `timeoutMs` passes first, so shutdown stays bounded by
   * the deploy's stop grace (OPS-21) and BullMQ's own close can still
   * hand a stuck job back to the queue.
   */
  waitForIdle(timeoutMs: number): Promise<boolean> {
    if (this.activeRequests + this.activeJobs === 0) {
      return Promise.resolve(true)
    }
    if (timeoutMs <= 0) {
      return Promise.resolve(false)
    }
    return new Promise<boolean>((resolve) => {
      let timer: ReturnType<typeof setTimeout>
      const onIdle = (idle: boolean) => {
        clearTimeout(timer)
        resolve(idle)
      }
      timer = setTimeout(() => {
        this.idleWaiters.delete(onIdle)
        resolve(false)
      }, timeoutMs)
      timer.unref?.()
      this.idleWaiters.add(onIdle)
    })
  }

  /**
   * Restore the accepting state. For tests only: a real process drains
   * once, immediately before it exits.
   */
  reset(): void {
    this.readiness = 'accepting'
    this.drainingSince = undefined
    this.activeRequests = 0
    this.activeJobs = 0
    for (const waiter of this.idleWaiters) {
      waiter(true)
    }
    this.idleWaiters.clear()
  }

  private track(enter: () => void, exit: () => void): () => void {
    enter()
    let released = false
    return () => {
      if (released) {
        return
      }
      released = true
      exit()
      if (this.activeRequests + this.activeJobs === 0) {
        for (const waiter of this.idleWaiters) {
          waiter(true)
        }
        this.idleWaiters.clear()
      }
    }
  }
}

/**
 * The one runtime instance every entry point in this process shares:
 * the HTTP server and (in a combined deployment) the workers observe
 * the same drain decision. Separate processes each hold their own.
 */
export const processRuntime = new ProcessRuntimeService()
