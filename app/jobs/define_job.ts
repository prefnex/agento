import type { VineValidator } from '@vinejs/vine'
import type { Infer, SchemaTypes } from '@vinejs/vine/types'
import type { QueueName } from '#config/queue'

/**
 * Context handed to a job handler alongside the validated payload.
 */
export interface JobContext {
  /**
   * The payload version the job was enqueued with. Either the current
   * version or one of the definition's previous versions (QL-24).
   */
  version: number
  /**
   * 1-based attempt number currently executing.
   */
  attempt?: number
  /**
   * Total attempts configured for this job.
   */
  maxAttempts?: number
  /**
   * True when this execution is the final configured retry attempt.
   */
  isFinalAttempt?: boolean
  /**
   * Aborted when the worker starts to shut down. A job that takes minutes
   * stops there and defers itself, so the next worker goes on with it.
   */
  closing?: AbortSignal
}

/**
 * A background job definition: an entry point that turns input into data
 * and calls a service (ARC-05), like a controller. No business logic
 * belongs here; the handler resolves a service from the container, e.g.
 * `const service = await app.container.make(SomeService)`, and delegates.
 *
 * `payload` is a compiled VineJS validator (ARC-42); the worker validates
 * incoming data with it before the handler is called, so `handle` only
 * ever receives valid data. Handlers must be safe to run twice (Q-03).
 */
export interface JobDefinition<Data = unknown> {
  name: string
  queue: QueueName
  version: number
  previousVersions: readonly number[]
  payload: { validate(data: unknown): Promise<Data> }
  handle(data: Data, context: JobContext): Promise<void>
}

/**
 * A handler throws this to defer the job to `wakeAtMs` WITHOUT consuming
 * a retry attempt (per-chat pacing): the queue integration moves the
 * job back to delayed via BullMQ `moveToDelayed` instead of failing it,
 * so pacing waits never burn the bounded attempts reserved for real
 * send errors.
 */
export class DeferredJobError extends Error {
  readonly wakeAtMs: number

  constructor(wakeAtMs: number) {
    super('Job deferred')
    this.name = 'DeferredJobError'
    this.wakeAtMs = wakeAtMs
  }
}

/**
 * A handler throws this to fail the job permanently: the queue
 * integration maps it to BullMQ's `UnrecoverableError`, so the job lands
 * in the failed (dead-letter) state on the first attempt without
 * burning retries (QL-25). Carries no payload — message text and
 * secrets never belong in an error.
 */
export class PermanentJobError extends Error {
  constructor(message = 'Job failed permanently') {
    super(message)
    this.name = 'PermanentJobError'
  }
}

/**
 * Define a background job.
 *
 * @example
 * export const sendMessageJob = defineJob({
 *   name: 'message.send',
 *   queue: 'outbound',
 *   version: 1,
 *   payload: vine.create({ channelId: vine.string() }),
 *   async handle(data) {
 *     const service = await app.container.make(MessageService)
 *     await service.send(data.channelId)
 *   },
 * })
 */
export function defineJob<Schema extends SchemaTypes>(definition: {
  name: string
  queue: QueueName
  version: number
  previousVersions?: readonly number[]
  payload: VineValidator<Schema, any>
  handle(data: Infer<Schema>, context: JobContext): Promise<void>
}): JobDefinition<Infer<Schema>> {
  return {
    name: definition.name,
    queue: definition.queue,
    version: definition.version,
    previousVersions: definition.previousVersions ?? [],
    payload: definition.payload,
    handle: definition.handle,
  }
}
