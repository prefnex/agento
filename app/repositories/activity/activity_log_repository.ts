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
