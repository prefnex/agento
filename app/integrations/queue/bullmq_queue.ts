import { Queue, UnrecoverableError, Worker } from 'bullmq'
import type { BackoffOptions, Job } from 'bullmq'
import { Redis } from 'ioredis'
import logger from '@adonisjs/core/services/logger'
import queueConfig, { QUEUE_NAMES } from '#config/queue'
import type { QueueConfig, QueueName } from '#config/queue'
import type { JobDefinition } from '#jobs/define_job'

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

export interface EnqueueOptions {
  /**
   * Forwarded to BullMQ as the job id. A later task uses it to dedupe
   * enqueues of the same unit of work.
   */
  jobId?: string
  version?: number
  attempts?: number
  backoff?: BackoffOptions
}

/**
 * BullMQ-backed implementation of the app's background queue (ARC-21).
 * This is the only file allowed to import `bullmq` or `ioredis`.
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

    return queue.add(
      jobName,
      { v: options.version ?? definition.version, data: payload },
      {
        jobId: options.jobId,
        attempts: options.attempts ?? this.config.defaultJobOptions.attempts,
        backoff: options.backoff ?? this.config.defaultJobOptions.backoff,
      }
    )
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
      jobName,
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
    for (const queueName of queueNames) {
      if (!(QUEUE_NAMES as readonly string[]).includes(queueName)) {
        throw new Error(`Unknown queue "${queueName}". Valid queues: ${QUEUE_NAMES.join(', ')}`)
      }
      if (this.workers.has(queueName)) {
        continue
      }

      const connection = this.createConnection()
      const worker = new Worker<QueuePayload>(queueName, this.processor, {
        connection,
        concurrency: this.config.queues[queueName].concurrency,
      })
      worker.on('error', (error) => {
        logger.use('app').error({ err: error }, `Queue worker "${queueName}" error`)
      })
      this.workers.set(queueName, { worker, connection })
    }
  }

  /**
   * Close all running workers. BullMQ's `worker.close()` waits for jobs
   * already in hand to finish before resolving (OPS-21).
   */
  async stopWorkers(): Promise<void> {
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
      queue = new Queue<QueuePayload>(queueName, { connection: this.getQueueConnection() })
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

  private processor = async (job: Job<QueuePayload>): Promise<void> => {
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
    await definition.handle(validatedData, {
      version,
      attempt,
      maxAttempts,
      isFinalAttempt: attempt >= maxAttempts,
    })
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
    const connection = new Redis({
      host: this.config.connection.host,
      port: this.config.connection.port,
      password: this.config.connection.password,
      db: this.config.connection.db,
      maxRetriesPerRequest: options.failFast ? 1 : null,
      ...(options.failFast ? { enableOfflineQueue: false } : {}),
    })
    // BullMQ surfaces connection failures through its own queue/worker
    // error events; this only prevents an unhandled ioredis 'error' event
    // (e.g. on a worker's caller-supplied client, which BullMQ duplicates
    // and otherwise does not use itself) from crashing the process.
    connection.on('error', () => {})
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
