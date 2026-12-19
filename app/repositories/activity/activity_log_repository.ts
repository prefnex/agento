import type { DateTime } from 'luxon'
import type { TransactionClientContract } from '@adonisjs/lucid/types/database'
import ActivityLog from '#models/activity_log'

export interface NewActivityLogRecord {
  occurredAt: DateTime
  action: string
  service: string | null
  accountLabel: string | null
  counterparty: string | null
  decisionSource: string
  result: string
  params: Record<string, string | number | boolean>
  approvalId: string | null
  taskId: string | null
}

export default class ActivityLogRepository {
  /** True when the user already has an entry for `action` at/after `since`. */
  async hasRecentAction(
    userId: string,
    action: string,
    since: DateTime,
    trx?: TransactionClientContract
  ): Promise<boolean> {
    const row = await ActivityLog.query({ client: trx })
      .where({ userId, action })
      .where('occurred_at', '>=', since.toJSDate())
      .select('id')
      .first()
    return row !== null
  }
  /** The owner's own rows, oldest first (K047 export). */
  async listForUser(userId: string): Promise<ActivityLog[]> {
    return ActivityLog.query().where('userId', userId).orderBy('occurredAt', 'asc').exec()
  }

  async appendForUser(
    userId: string,
    entry: NewActivityLogRecord,
    trx: TransactionClientContract
  ): Promise<ActivityLog> {
    return ActivityLog.create(
      {
        userId,
        occurredAt: entry.occurredAt,
        action: entry.action,
        service: entry.service,
        accountLabel: entry.accountLabel,
        counterparty: entry.counterparty,
        decisionSource: entry.decisionSource,
        result: entry.result,
        params: entry.params,
        approvalId: entry.approvalId,
        taskId: entry.taskId,
      },
      { client: trx }
    )
  }
}
