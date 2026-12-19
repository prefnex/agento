import db from '@adonisjs/lucid/services/db'
import type { TransactionClientContract } from '@adonisjs/lucid/types/database'
import UsageRecord, { type UsageKind } from '#models/usage_record'

export interface AppendUsageRecordData {
  userId: string
  taskId: string | null
  modelId: string
  kind: UsageKind
  inputTokens: number
  outputTokens: number
  cachedTokens: number
  audioSeconds: string | null
  providerCostUsd: string
  viaByok: boolean
  fallbackUsed: boolean
}

export interface UserUsageTotals {
  calls: number
  inputTokens: number
  outputTokens: number
  cachedTokens: number
  providerCostUsd: number
}

export default class UsageRecordRepository {
  /** Insert-only ledger append (AI-03): one row per provider attempt. */
  append(data: AppendUsageRecordData, trx?: TransactionClientContract): Promise<UsageRecord> {
    return UsageRecord.create(
      {
        userId: data.userId,
        taskId: data.taskId,
        modelId: data.modelId,
        kind: data.kind,
        inputTokens: data.inputTokens,
        outputTokens: data.outputTokens,
        cachedTokens: data.cachedTokens,
        audioSeconds: data.audioSeconds,
        providerCostUsd: data.providerCostUsd,
        viaByok: data.viaByok,
        fallbackUsed: data.fallbackUsed,
      },
      { client: trx }
    )
  }

  /** Total provider cost recorded for one task (K053 TSK-15 cost cap). */
  async sumCostForTask(
    userId: string,
    taskId: string,
    trx?: TransactionClientContract
  ): Promise<number> {
    const conn = trx ?? db
    const row = await conn
      .from('usage_records')
      .where('user_id', userId)
      .where('task_id', taskId)
      .select(conn.raw('coalesce(sum(provider_cost_usd), 0) as provider_cost_usd'))
      .first()
    return Number(row?.provider_cost_usd ?? 0)
  }

  async totalsForUser(userId: string, trx?: TransactionClientContract): Promise<UserUsageTotals> {
    const conn = trx ?? db
    const row = await conn
      .from('usage_records')
      .where('user_id', userId)
      .select(
        conn.raw(
          'count(*)::int as calls, ' +
            'coalesce(sum(input_tokens), 0)::int as input_tokens, ' +
            'coalesce(sum(output_tokens), 0)::int as output_tokens, ' +
            'coalesce(sum(cached_tokens), 0)::int as cached_tokens, ' +
            'coalesce(sum(provider_cost_usd), 0) as provider_cost_usd'
        )
      )
      .first()
    return {
      calls: Number(row?.calls ?? 0),
      inputTokens: Number(row?.input_tokens ?? 0),
      outputTokens: Number(row?.output_tokens ?? 0),
      cachedTokens: Number(row?.cached_tokens ?? 0),
      providerCostUsd: Number(row?.provider_cost_usd ?? 0),
    }
  }
}
