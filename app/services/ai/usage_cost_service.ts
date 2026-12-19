import { inject } from '@adonisjs/core'
import UsageRecordRepository from '#repositories/ai/usage_record_repository'

/**
 * The ai module's doorway for task-linked usage cost (K053/TSK-15):
 * other modules read totals through here instead of reaching into
 * the ai repository (ARC-31).
 */
@inject()
export default class UsageCostService {
  constructor(private usage: UsageRecordRepository) {}

  /** Total provider cost recorded for one task, in USD. */
  async sumCostForTask(userId: string, taskId: string): Promise<number> {
    return this.usage.sumCostForTask(userId, taskId)
  }
}
