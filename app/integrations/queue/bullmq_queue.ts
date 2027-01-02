import { Queue, UnrecoverableError, Worker } from 'bullmq'
import type { BackoffOptions, Job } from 'bullmq'
import { Redis } from 'ioredis'
import logger from '@adonisjs/core/services/logger'
import queueConfig, { QUEUE_NAMES } from '#config/queue'
import type { QueueConfig, QueueName } from '#config/queue'
import { DeferredJobError, PermanentJobError, type JobDefinition } from '#jobs/define_job'
import { TransientChannelError } from '#contracts/channel_sender'
import { processRuntime } from '#services/system/process_runtime_service'

/**
 * Stable scheduler id for a singleton scheduled job (SO-04): the job
 * name itself. Every process registering the same schedule upserts the
 * same scheduler, so one occurrence exists across all workers and a
 * replayed registration updates it instead of duplicating the tick.
 */
export function scheduledJobSchedulerId(jobName: string): string {
  const schedulerId = jobName.trim()
  if (!schedulerId) {
    throw new Error('Scheduled job name must not be empty')
  }
  return schedulerId
}

/**
 * The data every job is enqueued with: the payload version it was written
 * with (`v`) alongside the payload itself (QL-24). The worker accepts the
 * current version and the versions listed in `previousVersions`, so jobs
 * queued before a rolling deploy still run.
 */
export interface QueuePayload {
  v: number
  data: unknown
}

/**
 * How long an enqueue (or schedule) waits for the shared queue connection
 * to become ready before failing fast. BullMQ waits for a `ready` event
 * that never arrives when a queue is created while Redis is unreachable,
 * regardless of the client's offline-queue settings, so the wait is
 * bounded here and later attempts fail immediately for a short window
 * instead of each waiting out the full timeout.
 */
const QUEUE_READY_TIMEOUT_MS = 1000
const QUEUE_UNAVAILABLE_WINDOW_MS = 1000

/**
 * BullMQ rejects custom job ids containing ':' (its own separator)
 * unless the id splits into exactly 3 parts — and a caller-supplied
 * poisoned id would otherwise throw on EVERY enqueue, wedging the
 * outbox reconciler on the same row forever (K044-R1). Defense in
 * depth: an id BullMQ would reject is dropped (BullMQ mints its own)
 * with a keyed warn, never thrown. Valid ids pass through unchanged.
 */
export function sanitizeBullJobId(jobId: string | undefined): string | undefined {
  if (jobId === undefined) {
    return undefined
  }
  if (jobId.includes(':') && jobId.split(':').length !== 3) {
    logger.warn(
      { reason: 'bullmq_job_id_sanitized' },
      'Dropped a custom BullMQ job id that BullMQ would reject'
    )
    return undefined
  }
  return jobId
}

/** One job's outcome by enqueue-time id: state, return value, failure reason. */
export interface JobOutcome {
  state: string
  returnvalue: unknown
  failedReason: string | null
}

export interface EnqueueOptions {
  /**
   * Forwarded to BullMQ as the job id. A later task uses it to dedupe
   * enqueues of the same unit of work.
   */
  jobId?: string
  version?: number
  attempts?: number
  backoff?: BackoffOptions
  /** Forwarded to BullMQ: hold the job back this many milliseconds. */
  delay?: number
  /**
   * Forwarded to BullMQ: drop the job from Redis once it completes, so
   * a custom `jobId` does not stay burned forever (K061-R1). Without
   * it, a repeat enqueue under the same id silently no-ops. Accepts
   * BullMQ's bounded-retention form `{ age, count }` (K068-R4).
   */
  removeOnComplete?: boolean | { age: number; count?: number }
  /**
   * Forwarded to BullMQ: bounded retention for failed jobs, same
   * forms as `removeOnComplete` (K068-R4).
   */
  removeOnFail?: boolean | { age: number; count?: number }
}

/**
 * Creates one ioredis client from the queue config — the single
 * connection factory for the queue integration. BullMQ cannot construct
 * ioredis clients from plain connection options in a native ESM
 * process, so callers build clients themselves. The no-op `error`
 * listener prevents an unhandled ioredis `error` event (e.g. on a
 * worker's caller-supplied client, which BullMQ duplicates and
 * otherwise does not use itself) from crashing the process; BullMQ
 * surfaces connection failures through its own queue/worker events.
 */
export function createQueueRedisConnection(
  config: QueueConfig,
  options: { failFast?: boolean } = {}
): Redis {
  const connection = new Redis({
    host: config.connection.host,
    port: config.connection.port,
    username: config.connection.username,
    password: config.connection.password,
    tls: config.connection.tls ? {} : undefined,
    db: config.connection.db,
    // Worker clients keep `maxRetriesPerRequest: null`, which BullMQ
    // requires; the shared queue/store client fails fast instead.
    maxRetriesPerRequest: options.failFast ? 1 : null,
    ...(options.failFast ? { enableOfflineQueue: false } : {}),
  })
  connection.on('error', () => {})
  return connection
}

/**
 * Worker backoff strategy (QL-30): a {@link TransientChannelError}
 * carrying `retryAfterMs` (Telegram `retry_after` on `429`) delays the
 * retry by exactly that long; every other error mirrors BullMQ's
 * builtin formulas exactly, jitter included (`fixed`: the delay, drawn
 * down by `jitter`; `exponential`: `delay * 2^(attempts-1)`, likewise).
 * BullMQ only consults a custom strategy for non-builtin backoff types,
 * so `enqueue` rewrites builtin types to `channel:<type>` (see
 * {@link withChannelRetryStrategy}); any other `channel:*` type is a
 * programming error and throws, like BullMQ's own unknown-strategy
 * failure, instead of silently defaulting.
 */
export function outboundAwareBackoffStrategy(
  attemptsMade: number,
  type: string | undefined,
  err: Error | undefined,
  job: { opts?: { backoff?: BackoffOptions | number } } | undefined
): number {
  if (err instanceof TransientChannelError && err.retryAfterMs !== undefined) {
    return err.retryAfterMs
  }
  const backoff = job?.opts?.backoff
  const baseDelay =
    typeof backoff === 'object' && backoff !== null && typeof backoff.delay === 'number'
      ? backoff.delay
      : typeof backoff === 'number'
        ? backoff
        : 1000
  const jitter =
    typeof backoff === 'object' && backoff !== null && typeof backoff.jitter === 'number'
      ? backoff.jitter
      : 0

  if (type === 'channel:fixed') {
    if (jitter > 0) {
      const minDelay = baseDelay * (1 - jitter)
      return Math.floor(Math.random() * baseDelay * jitter + minDelay)
    }
    return baseDelay
  }
  if (type === 'channel:exponential') {
    const maxDelay = Math.round(2 ** Math.max(0, attemptsMade - 1) * baseDelay)
    if (jitter > 0) {
      const minDelay = maxDelay * (1 - jitter)
      return Math.floor(Math.random() * maxDelay * jitter + minDelay)
    }
    return maxDelay
  }
  throw new Error(
    `Unknown backoff strategy ${type}. ` +
      `If a custom backoff strategy is used, specify it when the queue is created.`
  )
}

/**
 * Rewrites a builtin BullMQ backoff (`exponential`/`fixed`) to the
 * `channel:<type>` custom strategy above, preserving delay and jitter,
 * so a transient channel error's `retryAfterMs` is honored on retry.
 *
 * Rolling-deploy hazard (QL-24): jobs enqueued by new code carry the
 * `channel:*` type; an old worker without this strategy throws
 * "Unknown backoff strategy" when such a job fails and is retried.
 * Ship workers with this strategy before/with producers in the same
 * release — never enqueue from a newer web process against older
 * workers.
 */
function withChannelRetryStrategy(
  backoff: BackoffOptions | number | undefined
): BackoffOptions | undefined {
  if (backoff === undefined) {
    return undefined
  }
  if (typeof backoff === 'number') {
    return { type: 'channel:fixed', delay: backoff }
  }
  if (backoff.type === 'exponential' || backoff.type === 'fixed') {
    return { ...backoff, type: `channel:${backoff.type}` }
  }
  return backoff
}

/**
 * BullMQ-backed implementation of the app's background queue (ARC-21).
 * Only files under `integrations/queue` may import `bullmq` or `ioredis`.
 *
 * Constructing the instance and registering job definitions never opens a
 * Redis connection, so booting the app (web server, ace commands such as
 * migrations) does not depend on Redis. BullMQ `Queue`s are created lazily
 * on first use per queue name and share a single ioredis client; workers
 * connect only when `startWorkers` is called, each with its own client
 * (BullMQ duplicates it for its blocking connection).
 */
export default class BullmqQueue {
  private config: QueueConfig
  private queues = new Map<QueueName, Queue<QueuePayload>>()
  private workers = new Map<QueueName, { worker: Worker<QueuePayload>; connection: Redis }>()
  private connections = new Set<Redis>()
  private queueConnection: Redis | undefined
  private definitions = new Map<string, JobDefinition>()
  private closed = false
  /** Tells the jobs in hand that the workers are closing. */
  private closing = new AbortController()
  private queueUnavailableUntil = 0

  constructor(config: QueueConfig = queueConfig) {
    this.config = config
  }

  /**
   * Number of ioredis clients created so far. Zero until the first
   * `enqueue`/`getQueue` (one shared client for all queues) or
   * `startWorkers` (one client per worker).
   */
  get connectionCount(): number {
    return this.connections.size
  }

  /**
   * Register job definitions so they can be enqueued and processed.
   * Registering a name that is already registered replaces its definition.
   */
  register(...definitions: JobDefinition[]): void {
    for (const definition of definitions) {
      this.definitions.set(definition.name, definition)
    }
  }

  /**
   * The registered definition for a job name, or `undefined` when no
   * definition is registered for it.
   */
  getDefinition(jobName: string): JobDefinition | undefined {
    return this.definitions.get(jobName)
  }

  /**
   * Enqueue a registered job on the queue its definition names, stamped
   * with the definition's current payload version. Attempts and backoff
   * come from the queue config unless overridden per call.
   */
  async enqueue(
    jobName: string,
    payload: unknown,
    options: EnqueueOptions = {}
  ): Promise<Job<QueuePayload>> {
    const definition = this.definitions.get(jobName)
    if (!definition) {
      throw new Error(`Unknown job "${jobName}": no definition is registered for it`)
    }

    const queue = this.getQueue(definition.queue)
    await this.waitForQueueReady(queue)

    // K053-R1: deterministic job ids (task.dispatch:<taskId>) are
    // reused across wake-ups; a retained completed/failed job would
    // swallow the re-enqueue (BullMQ dedupes on job id), so finished
    // jobs are removed first (K048-R1 precedent).
    const sanitizedJobId = sanitizeBullJobId(options.jobId)
    if (sanitizedJobId) {
      const existing = await queue.getJob(sanitizedJobId)
      if (existing && existing.name === jobName) {
        const state = await existing.getState()
        if (state === 'completed' || state === 'failed') {
          await existing.remove()
        }
      }
    }

    return queue.add(
      jobName,
      { v: options.version ?? definition.version, data: payload },
      {
        jobId: sanitizeBullJobId(options.jobId),
        attempts: options.attempts ?? this.config.defaultJobOptions.attempts,
        backoff: withChannelRetryStrategy(options.backoff ?? this.config.defaultJobOptions.backoff),
        delay: options.delay,
        removeOnComplete: options.removeOnComplete,
        removeOnFail: options.removeOnFail,
      }
    )
  }

  /**
   * The BullMQ state of one job by its enqueue-time job id (`waiting`,
   * `active`, `completed`, `failed`, …), or `undefined` when no job with
   * that id exists for the definition. Used by the vault key rotation
   * resume path (K048-R1) to tell a queued drain from a finished one.
   */
  async getJobState(jobName: string, jobId: string): Promise<string | undefined> {
    const definition = this.definitions.get(jobName)
    if (!definition) {
      throw new Error(`Unknown job "${jobName}": no definition is registered for it`)
    }
    const queue = this.getQueue(definition.queue)
    await this.waitForQueueReady(queue)
    const job = await queue.getJob(jobId)
    if (!job || job.name !== jobName) {
      return undefined
    }
    return job.getState()
  }

  /**
   * The outcome of one job by its enqueue-time job id: BullMQ state,
   * the handler's return value (completed jobs), and the failure
   * reason (failed jobs). Used by the exec transport (EX-12) to poll
   * for the executor's result record: the executor's return value IS
   * the record. `undefined` when no job with that id exists.
   */
  async getJobOutcome(jobName: string, jobId: string): Promise<JobOutcome | undefined> {
    const definition = this.definitions.get(jobName)
    if (!definition) {
      throw new Error(`Unknown job "${jobName}": no definition is registered for it`)
    }
    const queue = this.getQueue(definition.queue)
    await this.waitForQueueReady(queue)
    const job = await queue.getJob(jobId)
    if (!job || job.name !== jobName) {
      return undefined
    }
    return {
      state: await job.getState(),
      returnvalue: job.returnvalue,
      failedReason: job.failedReason ?? null,
    }
  }

  /**
   * Removes one job by its enqueue-time job id. Returns false when no
   * matching job exists. Callers remove only finished (completed/failed)
   * jobs before re-adding under the same stable id (K048-R1): BullMQ
   * dedupes on job id, so a kept finished job would swallow the retry.
   */
  async removeJob(jobName: string, jobId: string): Promise<boolean> {
    const definition = this.definitions.get(jobName)
    if (!definition) {
      throw new Error(`Unknown job "${jobName}": no definition is registered for it`)
    }
    const queue = this.getQueue(definition.queue)
    await this.waitForQueueReady(queue)
    const job = await queue.getJob(jobId)
    if (!job || job.name !== jobName) {
      return false
    }
    await job.remove()
    return true
  }

  /**
   * Create or update a repeating schedule for a registered job. The
   * scheduler id is the job name, so calling this again with the same job
   * updates the existing scheduler instead of creating a duplicate
   * (https://docs.bullmq.io/guide/job-schedulers):
   *
   * `queue.upsertJobScheduler(jobName, { every: everyMs }, { name: jobName, data, opts })`
   *
   * Scheduled jobs carry an empty payload, stamped with the definition's
   * current version.
   */
  async schedule(jobName: string, everyMs: number): Promise<Job<QueuePayload>> {
    const definition = this.definitions.get(jobName)
    if (!definition) {
      throw new Error(`Unknown job "${jobName}": no definition is registered for it`)
    }

    const queue = this.getQueue(definition.queue)
    await this.waitForQueueReady(queue)

    return queue.upsertJobScheduler(
      scheduledJobSchedulerId(jobName),
      { every: everyMs },
      {
        name: jobName,
        data: { v: definition.version, data: {} },
        opts: {
          attempts: this.config.defaultJobOptions.attempts,
          backoff: this.config.defaultJobOptions.backoff,
        },
      }
    )
  }

  /**
   * Start one BullMQ worker per queue name, using that queue's configured
   * concurrency. Queue names that already have a worker are skipped.
   */
  startWorkers(queueNames: readonly QueueName[]): void {
    if (this.closing.signal.aborted) {
      this.closing = new AbortController()
    }
    for (const queueName of queueNames) {
      if (!(QUEUE_NAMES as readonly string[]).includes(queueName)) {
        throw new Error(`Unknown queue "${queueName}". Valid queues: ${QUEUE_NAMES.join(', ')}`)
      }
      if (this.workers.has(queueName)) {
        continue
      }

      const connection = this.createConnection()
      const worker = new Worker<QueuePayload>(queueName, this.processor, {
        prefix: this.config.prefix,
        connection,
        concurrency: this.config.queues[queueName].concurrency,
        limiter: this.config.queues[queueName].limiter,
        settings: { backoffStrategy: outboundAwareBackoffStrategy },
      })
      worker.on('error', (error) => {
        logger.use('app').error({ err: error }, `Queue worker "${queueName}" error`)
      })
      this.workers.set(queueName, { worker, connection })
    }
  }

  /**
   * Close all running workers. BullMQ's `worker.close()` waits for jobs
   * already in hand to finish before resolving (OPS-21); a long one hears
   * it through `JobContext.closing`.
   */
  async stopWorkers(): Promise<void> {
    this.closing.abort()
    const entries = [...this.workers.values()]
    this.workers.clear()
    await Promise.all(entries.map(({ worker }) => worker.close()))
    await this.disconnectConnections(entries.map(({ connection }) => connection))
  }

  /**
   * Stop workers and close all queues (and their Redis connections).
   */
  async close(): Promise<void> {
    if (this.closed) {
      return
    }
    this.closed = true
    await this.stopWorkers()
    const queues = [...this.queues.values()]
    this.queues.clear()
    await Promise.all(queues.map((queue) => queue.close()))
    await this.disconnectConnections([...this.connections])
    this.queueConnection = undefined
  }

  /**
   * Get the BullMQ queue for a configured queue name, creating it (and the
   * shared queue connection) on first use.
   */
  getQueue(queueName: QueueName): Queue<QueuePayload> {
    if (!(QUEUE_NAMES as readonly string[]).includes(queueName)) {
      throw new Error(`Unknown queue "${queueName}"`)
    }

    let queue = this.queues.get(queueName)
    if (!queue) {
      queue = new Queue<QueuePayload>(queueName, {
        prefix: this.config.prefix,
        connection: this.getQueueConnection(),
      })
      this.queues.set(queueName, queue)
    }
    return queue
  }

  /**
   * Get the currently running workers, one per served queue.
   */
  getWorkers(): Worker<QueuePayload>[] {
    return [...this.workers.values()].map(({ worker }) => worker)
  }

  private processor = async (job: Job<QueuePayload>, token?: string): Promise<void> => {
    const definition = this.definitions.get(job.name)
    if (!definition) {
      throw new UnrecoverableError(`Unknown job "${job.name}" on queue "${job.queueName}"`)
    }

    const version = job.data?.v
    if (version !== definition.version && !definition.previousVersions.includes(version)) {
      throw new UnrecoverableError(
        `Unsupported payload version ${version} for job "${job.name}" ` +
          `(current: ${definition.version}, previous: ${definition.previousVersions.join(', ') || 'none'})`
      )
    }

    let validatedData: unknown
    try {
      validatedData = await definition.payload.validate(job.data.data)
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error)
      throw new UnrecoverableError(`Invalid payload for job "${job.name}": ${message}`)
    }

    const attempt = (job.attemptsMade ?? 0) + 1
    const maxAttempts = job.opts.attempts ?? 1
    const releaseJob = processRuntime.trackJob()
    try {
      await definition.handle(validatedData, {
        version,
        attempt,
        maxAttempts,
        isFinalAttempt: attempt >= maxAttempts,
        closing: this.closing.signal,
      })
    } catch (error) {
      // Attempt-free deferral (per-chat pacing, QL-30): move the job
      // back to delayed without consuming an attempt (`skipAttempt`),
      // then return — BullMQ's completion step no-ops on a job that is
      // no longer active, so the job simply waits for its slot.
      if (error instanceof DeferredJobError) {
        await job.moveToDelayed(error.wakeAtMs, token)
        return
      }
      // A handler's permanent failure dead-letters immediately (QL-25):
      // BullMQ's UnrecoverableError fails the job without burning the
      // remaining retry attempts. The handler already logged the
      // keyed failure entry; only a generic message crosses here.
      if (error instanceof PermanentJobError) {
        throw new UnrecoverableError(`Job "${job.name}" failed permanently`)
      }
      throw error
    } finally {
      releaseJob()
    }
  }

  /**
   * Wait (boundedly) for a queue's connection to be ready, so enqueues and
   * schedules fail fast while Redis is unreachable instead of waiting for a
   * reconnection that may never come. The underlying client keeps retrying
   * in the background, so it recovers on its own once Redis is back.
   */
  private async waitForQueueReady(queue: Queue<QueuePayload>): Promise<void> {
    if (Date.now() < this.queueUnavailableUntil) {
      throw new Error('Redis is unreachable: queue connection is not ready')
    }

    let timer: ReturnType<typeof setTimeout> | undefined
    try {
      await Promise.race([
        queue.waitUntilReady(),
        new Promise<never>((_, reject) => {
          timer = setTimeout(
            () => reject(new Error('Redis is unreachable: queue connection is not ready')),
            QUEUE_READY_TIMEOUT_MS
          )
        }),
      ])
      this.queueUnavailableUntil = 0
    } catch (error) {
      this.queueUnavailableUntil = Date.now() + QUEUE_UNAVAILABLE_WINDOW_MS
      throw error
    } finally {
      if (timer) {
        clearTimeout(timer)
      }
    }
  }

  /**
   * The single ioredis client shared by all BullMQ `Queue`s, created lazily
   * on first use.
   */
  private getQueueConnection(): Redis {
    // The shared queue client fails fast when Redis is unreachable, so an
    // enqueue rejects instead of waiting forever. Worker clients keep
    // `maxRetriesPerRequest: null`, which BullMQ requires for workers.
    this.queueConnection ??= this.createConnection({ failFast: true })
    return this.queueConnection
  }

  /**
   * Create one Redis connection from the single connection setup in the
   * queue config. BullMQ cannot construct ioredis clients from plain
   * connection options in a native ESM process, so the integration builds
   * the clients itself. BullMQ treats caller-supplied clients as shared
   * and leaves them open when a queue or worker closes, so the integration
   * tracks every client it creates and disconnects them in `close()` (and,
   * for worker clients, in `stopWorkers()`).
   */
  private createConnection(options: { failFast?: boolean } = {}): Redis {
    const connection = createQueueRedisConnection(this.config, options)
    this.connections.add(connection)
    return connection
  }

  private async disconnectConnections(connections: Redis[]): Promise<void> {
    await Promise.all(
      connections.map(async (connection) => {
        this.connections.delete(connection)
        try {
          await connection.quit()
        } catch {
          connection.disconnect()
        }
      })
    )
  }
}
