import { inject } from '@adonisjs/core'
import { DateTime } from 'luxon'
import type { TransactionClientContract } from '@adonisjs/lucid/types/database'
import type ActivityLog from '#models/activity_log'
import ActivityLogRepository from '#repositories/activity/activity_log_repository'
import type { Actor } from '#services/actor'

export type ActivityAction = `${string}.${string}`

export type ActivityDecisionSource = 'direct' | 'standing' | 'automatic' | 'user' | 'instance_admin'

export type ActivityResult = 'success' | 'failed' | 'rejected' | 'expired'

export type ActivityParams = Record<string, string | number | boolean>

export interface ActivityEntry {
  action: ActivityAction
  decisionSource: ActivityDecisionSource
  result: ActivityResult
  service?: string | null
  accountLabel?: string | null
  counterparty?: string | null
  params?: ActivityParams
  approvalId?: string | null
  taskId?: string | null
}

@inject()
export default class ActivityService {
  constructor(private activityLogRepository: ActivityLogRepository) {}

  /** Whether an entry for `action` was already recorded for this user since `since`. */
  async hasRecentEntry(userId: string, action: ActivityAction, since: DateTime): Promise<boolean> {
    return this.activityLogRepository.hasRecentAction(userId, action, since)
  }

  async append(
    actor: Actor,
    entry: ActivityEntry,
    trx: TransactionClientContract
  ): Promise<ActivityLog> {
    return this.activityLogRepository.appendForUser(
      actor.userId,
      {
        occurredAt: DateTime.now(),
        action: entry.action,
        service: entry.service ?? null,
        accountLabel: entry.accountLabel ?? null,
        counterparty: entry.counterparty ?? null,
        decisionSource: entry.decisionSource,
        result: entry.result,
        params: entry.params ?? {},
        approvalId: entry.approvalId ?? null,
        taskId: entry.taskId ?? null,
      },
      trx
    )
  }
}
