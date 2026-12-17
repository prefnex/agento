import type { DateTime } from 'luxon'
import type { TransactionClientContract } from '@adonisjs/lucid/types/database'
import OutboxEntry from '#models/outbox_entry'

export interface NewOutboxEntryRecord {
  userId: string | null
  jobName: string
  queue: string
  payload: unknown
  payloadVersion: number
  createdAt?: DateTime
}

/**
 * Instance-level reads: the reconciler serves every user, so these methods
 * deliberately do not take a `userId` (unlike user-scoped repositories).
 */
export default class OutboxRepository {
  async insert(entry: NewOutboxEntryRecord, trx: TransactionClientContract): Promise<OutboxEntry> {
    return OutboxEntry.create(
      {
        userId: entry.userId,
        jobName: entry.jobName,
        queue: entry.queue,
        payload: entry.payload as any,
        payloadVersion: entry.payloadVersion,
        ...(entry.createdAt ? { createdAt: entry.createdAt } : {}),
      },
      { client: trx }
    )
  }

  async listPending(options: { olderThan: DateTime; limit: number }): Promise<OutboxEntry[]> {
    return OutboxEntry.query()
      .where('createdAt', '<=', options.olderThan.toJSDate())
      .orderByRaw(`case when queue = 'interactive' then 0 else 1 end`)
      .orderBy('createdAt', 'asc')
      .limit(options.limit)
  }

  async deleteById(id: string, trx?: TransactionClientContract): Promise<boolean> {
    const deleted = await OutboxEntry.query(trx ? { client: trx } : undefined)
      .where('id', id)
      .delete()
    return Number(deleted) > 0
  }
}
