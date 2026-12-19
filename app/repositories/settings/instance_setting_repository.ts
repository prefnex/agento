import { DateTime } from 'luxon'
import type { TransactionClientContract } from '@adonisjs/lucid/types/database'
import InstanceSetting from '#models/instance_setting'

export interface UpsertInstanceSettingInput {
  key: string
  value: Record<string, unknown>
  secretValueEncrypted: Buffer | null
  updatedAt?: DateTime
}

export default class InstanceSettingRepository {
  findByKey(key: string, trx?: TransactionClientContract): Promise<InstanceSetting | null> {
    return InstanceSetting.query({ client: trx }).where('key', key).first()
  }

  async deleteByKey(key: string, trx?: TransactionClientContract): Promise<boolean> {
    const existing = await this.findByKey(key, trx)
    if (!existing) {
      return false
    }
    if (trx) {
      existing.useTransaction(trx)
    }
    await existing.delete()
    return true
  }

  async upsert(
    input: UpsertInstanceSettingInput,
    trx?: TransactionClientContract
  ): Promise<InstanceSetting> {
    const now = input.updatedAt ?? DateTime.now()
    const existing = await this.findByKey(input.key, trx)

    if (existing) {
      existing.merge({
        value: input.value,
        secretValueEncrypted: input.secretValueEncrypted,
        updatedAt: now,
      })
      if (trx) existing.useTransaction(trx)
      await existing.save()
      return existing
    }

    return InstanceSetting.create(
      {
        key: input.key,
        value: input.value,
        secretValueEncrypted: input.secretValueEncrypted,
        updatedAt: now,
      },
      { client: trx }
    )
  }
}
