import { inject } from '@adonisjs/core'
import app from '@adonisjs/core/services/app'
import logger from '@adonisjs/core/services/logger'
import { DateTime } from 'luxon'
import type { TransactionClientContract } from '@adonisjs/lucid/types/database'
import queueConfig from '#config/queue'
import OutboxRepository from '#repositories/queue/outbox_repository'

@inject()
export default class OutboxService {
  constructor(private outboxRepository: OutboxRepository) {}

  async add(
    userId: string | null,
    jobName: string,
    payload: unknown,
    trx: TransactionClientContract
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
        payload: validatedPayload,
        payloadVersion: definition.version,
      },
      trx
    )

    trx.after('commit', async () => {
      try {
        await queue.enqueue(jobName, row.payload, {
          jobId: row.id,
          version: row.payloadVersion,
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
        await queue.enqueue(row.jobName, row.payload, {
          jobId: row.id,
          version: row.payloadVersion,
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
