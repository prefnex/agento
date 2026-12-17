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

export interface EnqueueOptions {
  /**
   * Forwarded to BullMQ as the job id. A later task uses it to dedupe
   * enqueues of the same unit of work.
   */
  jobId?: string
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

    return queue.add(
      jobName,
      { v: definition.version, data: payload },
      {
        jobId: options.jobId,
        attempts: options.attempts ?? this.config.defaultJobOptions.attempts,
        backoff: options.backoff ?? this.config.defaultJobOptions.backoff,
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

    await definition.handle(validatedData, { version })
  }

  /**
   * The single ioredis client shared by all BullMQ `Queue`s, created lazily
   * on first use.
   */
  private getQueueConnection(): Redis {
    this.queueConnection ??= this.createConnection()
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
  private createConnection(): Redis {
    const connection = new Redis({
      host: this.config.connection.host,
      port: this.config.connection.port,
      password: this.config.connection.password,
      db: this.config.connection.db,
      maxRetriesPerRequest: null,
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
