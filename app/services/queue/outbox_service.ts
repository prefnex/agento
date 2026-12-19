import { inject } from '@adonisjs/core'
import app from '@adonisjs/core/services/app'
import logger from '@adonisjs/core/services/logger'
import { DateTime } from 'luxon'
import type { TransactionClientContract } from '@adonisjs/lucid/types/database'
import queueConfig from '#config/queue'
import OutboxRepository from '#repositories/queue/outbox_repository'

/** Per-enqueue BullMQ options forwarded through the outbox (e.g. the
 * outbound queue's delay/attempts, QL-30). Persisted into the stored
 * payload at `add` time (`attempts`/`delayMs` keys, stripped by the
 * job's Vine validator) so a reconciler retry enqueues with the same
 * options instead of silently falling back to queue defaults. */
export interface OutboxEnqueueOptions {
  delay?: number
  attempts?: number
  /**
   * Stable BullMQ job id forwarded at enqueue time instead of the
   * outbox row id: lets a later caller inspect/remove the queued job
   * by id (e.g. re-enqueueing a failed vault key rotation, K048-R1)
   * and dedupes a re-enqueued extraction for the same run at the
   * queue level (`memory-extract-<runId>`, K044). Persisted into
   * the stored payload like attempts/delay above so a reconciler
   * retry enqueues under the same id.
   */
  jobId?: string
}

/** Reads payload-carried enqueue options back out of a stored outbox row. */
function enqueueOptionsFromPayload(payload: unknown): OutboxEnqueueOptions {
  if (typeof payload !== 'object' || payload === null) {
    return {}
  }
  const record = payload as Record<string, unknown>
  return {
    attempts: typeof record.attempts === 'number' ? record.attempts : undefined,
    delay: typeof record.delayMs === 'number' ? record.delayMs : undefined,
    jobId: typeof record.jobId === 'string' && record.jobId.length > 0 ? record.jobId : undefined,
  }
}

/** Merges enqueue options into a validated payload for durable storage. */
function withEnqueueOptions(payload: unknown, options: OutboxEnqueueOptions): unknown {
  if (
    typeof payload !== 'object' ||
    payload === null ||
    Array.isArray(payload) ||
    (options.attempts === undefined && options.delay === undefined && options.jobId === undefined)
  ) {
    return payload
  }
  return {
    ...(payload as Record<string, unknown>),
    ...(options.attempts !== undefined ? { attempts: options.attempts } : {}),
    ...(options.delay !== undefined ? { delayMs: options.delay } : {}),
    ...(options.jobId !== undefined ? { jobId: options.jobId } : {}),
  }
}

@inject()
export default class OutboxService {
  constructor(private outboxRepository: OutboxRepository) {}

  async add(
    userId: string | null,
    jobName: string,
    payload: unknown,
    trx: TransactionClientContract,
    enqueueOptions: OutboxEnqueueOptions = {}
  ): Promise<string> {
    const queue = await app.container.make('queue')

    const definition = queue.getDefinition(jobName)
    if (!definition) {
      throw new Error(`Unknown job "${jobName}": no definition is registered for it`)
    }

    const validatedPayload = await definition.payload.validate(payload)

    const row = await this.outboxRepository.insert(
      {
        userId,
        jobName,
        queue: definition.queue,
        payload: withEnqueueOptions(validatedPayload, enqueueOptions),
        payloadVersion: definition.version,
      },
      trx
    )

    trx.after('commit', async () => {
      try {
        await queue.enqueue(jobName, row.payload, {
          jobId: enqueueOptions.jobId ?? row.id,
          version: row.payloadVersion,
          delay: enqueueOptions.delay,
          attempts: enqueueOptions.attempts,
        })
        await this.outboxRepository.deleteById(row.id)
      } catch (error) {
        logger
          .use('app')
          .error(
            { err: error, outboxId: row.id, jobName },
            'Failed to enqueue outbox entry after commit; the reconciler will retry it'
          )
      }
    })

    return row.id
  }

  async reconcile(): Promise<number> {
    const queue = await app.container.make('queue')

    const olderThan = DateTime.now().minus({ milliseconds: queueConfig.outbox.graceMs })
    const rows = await this.outboxRepository.listPending({
      olderThan,
      limit: queueConfig.outbox.batchCap,
    })

    let enqueued = 0
    for (const row of rows) {
      try {
        const carried = enqueueOptionsFromPayload(row.payload)
        await queue.enqueue(row.jobName, row.payload, {
          jobId: carried.jobId ?? row.id,
          version: row.payloadVersion,
          attempts: carried.attempts,
          delay: carried.delay,
        })
        await this.outboxRepository.deleteById(row.id)
        enqueued++
      } catch (error) {
        logger
          .use('app')
          .error(
            { err: error, outboxId: row.id, jobName: row.jobName },
            'Failed to enqueue outbox entry during reconcile; it will be retried on the next run'
          )
      }
    }

    return enqueued
  }
}
