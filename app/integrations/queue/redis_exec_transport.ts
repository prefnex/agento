import type { QueueConfig } from '#config/queue'
import { QUEUE_NAMES } from '#config/queue'
import type { ExecRedisConnection } from '#config/exec'
import {
  ExecTransport,
  ExecTransportUnavailableError,
  execJobId,
  type ExecRecord,
  type ExecRequest,
} from '#contracts/exec_transport'
import { execRequestJob } from '#jobs/execution/exec_request_job'
import BullmqQueue, { type JobOutcome } from '#integrations/queue/bullmq_queue'

/**
 * BullMQ-backed exec transport (EX-12, K068-Q1=A): one BullMQ queue
 * instance bound to the DEDICATED exec Redis (`EXEC_REDIS_URL`), never
 * the main Redis. The executor service consumes the same queue from
 * the same dedicated instance and returns the result record as the
 * BullMQ job's return value; this transport polls that outcome until
 * the dispatch deadline.
 *
 * Jobs are enqueued with attempts=1: an exec request is never blindly
 * retried (EX-19) — a lost result maps to the honest `unknown`
 * outcome in the dispatcher, not a re-execution.
 */

const EXEC_JOB_NAME = execRequestJob.name
const POLL_INTERVAL_MS = 25

/**
 * Builds a BullmqQueue config for the exec Redis from the parsed
 * dedicated connection. Only the `exec` queue is ever used through
 * this instance; the other queue entries mirror the main config
 * shape so the type checks.
 */
export function execQueueConfig(connection: ExecRedisConnection): QueueConfig {
  const queues = Object.fromEntries(
    QUEUE_NAMES.map((name) => [name, { concurrency: name === 'exec' ? 2 : 1 }])
  ) as QueueConfig['queues']
  return {
    connection: {
      host: connection.host,
      port: connection.port,
      username: connection.username,
      password: connection.password,
      tls: connection.tls,
      db: connection.db,
    },
    defaultJobOptions: { attempts: 1, backoff: { type: 'exponential', delay: 1000 } },
    outbox: { reconcileEveryMs: 60_000, graceMs: 30_000, batchCap: 500 },
    queues,
  }
}

function isExecRecord(value: unknown, requestId: string): value is ExecRecord {
  if (value === null || typeof value !== 'object') {
    return false
  }
  const record = value as Record<string, unknown>
  return (
    record.requestId === requestId &&
    (record.status === 'succeeded' ||
      record.status === 'failed' ||
      record.status === 'rejected' ||
      record.status === 'unavailable' ||
      record.status === 'duplicate' ||
      record.status === 'indeterminate')
  )
}

export default class RedisExecTransport extends ExecTransport {
  private queue: BullmqQueue | undefined
  private queueOverride: BullmqQueue | undefined

  constructor(private connection: ExecRedisConnection | undefined) {
    super()
  }

  /**
   * Test seam: substitute the BullMQ queue instance, returns a
   * restore fn. Production construction never calls this.
   */
  setQueueForTesting(queue: BullmqQueue): () => void {
    const previous = this.queueOverride
    this.queueOverride = queue
    return () => {
      this.queueOverride = previous
    }
  }

  /** True when a dedicated exec Redis is configured. */
  get configured(): boolean {
    return this.connection !== undefined
  }

  private execQueue(): BullmqQueue {
    if (this.queueOverride) {
      return this.queueOverride
    }
    if (!this.connection) {
      throw new ExecTransportUnavailableError('EXEC_REDIS_URL is not configured')
    }
    this.queue ??= new BullmqQueue(execQueueConfig(this.connection))
    this.queue.register(execRequestJob)
    return this.queue
  }

  async enqueue(request: ExecRequest): Promise<void> {
    const queue = this.execQueue()
    try {
      await queue.enqueue(EXEC_JOB_NAME, request, {
        jobId: execJobId(request.requestId),
        attempts: 1,
        // Bounded retention (K068-R4): finished jobs (and their
        // return values) stay long enough for the dispatcher to poll
        // the result and for duplicate detection, then age out so the
        // dedicated Redis does not grow without bound. Dedupe after
        // eviction is still guarded by the dispatcher's in-process
        // set and the executor's seen-store TTL.
        removeOnComplete: { age: 900, count: 1000 },
        removeOnFail: { age: 900, count: 1000 },
      })
    } catch (error) {
      if (error instanceof ExecTransportUnavailableError) {
        throw error
      }
      throw new ExecTransportUnavailableError(
        error instanceof Error ? error.message : 'exec enqueue failed'
      )
    }
  }

  async hasRequest(requestId: string): Promise<boolean> {
    const queue = this.execQueue()
    try {
      return (await queue.getJobState(EXEC_JOB_NAME, execJobId(requestId))) !== undefined
    } catch {
      throw new ExecTransportUnavailableError('exec queue unreachable')
    }
  }

  async awaitResult(requestId: string, timeoutMs: number): Promise<ExecRecord | null> {
    const queue = this.execQueue()
    const deadline = Date.now() + timeoutMs
    for (;;) {
      let outcome: JobOutcome | undefined
      try {
        outcome = await queue.getJobOutcome(EXEC_JOB_NAME, execJobId(requestId))
      } catch {
        throw new ExecTransportUnavailableError('exec queue unreachable')
      }
      if (outcome?.state === 'completed') {
        return isExecRecord(outcome.returnvalue, requestId)
          ? outcome.returnvalue
          : { requestId, status: 'failed', error: 'invalid_executor_result' }
      }
      if (outcome?.state === 'failed') {
        // The executor handler crashed (or the payload was refused by
        // its processor) with attempts exhausted: whether the tool
        // ran is unknowable here, so this maps to null — the
        // dispatcher's honest `unknown` — never a silent retry.
        return null
      }
      if (Date.now() >= deadline) {
        return null
      }
      const { promise: slept, resolve: wake } = Promise.withResolvers<void>()
      setTimeout(wake, POLL_INTERVAL_MS)
      await slept
    }
  }

  async close(): Promise<void> {
    await this.queue?.close()
    this.queue = undefined
  }
}
