import { inject } from '@adonisjs/core'
import type { TransactionClientContract } from '@adonisjs/lucid/types/database'
import type { DateTime } from 'luxon'
import InstanceSettingRepository from '#repositories/settings/instance_setting_repository'

export interface InstanceSettingRecord {
  value: Record<string, unknown>
  secretValueEncrypted: Buffer | null
  updatedAt: DateTime
}

/**
 * The settings-owned doorway to `instance_settings` for services in
 * other modules (ARC-31: only the settings module may touch the
 * settings repository). Plain record in, plain record out — callers
 * own their key's value/secret shape and encryption. No activity
 * logging here: each owning service records its own actions.
 */
@inject()
export default class InstanceSettingStoreService {
  constructor(private instanceSettingRepository: InstanceSettingRepository) {}

  async read(key: string, trx?: TransactionClientContract): Promise<InstanceSettingRecord | null> {
    const row = await this.instanceSettingRepository.findByKey(key, trx)
    if (!row) {
      return null
    }
    const value =
      row.value !== null && typeof row.value === 'object' && !Array.isArray(row.value)
        ? (row.value as Record<string, unknown>)
        : {}
    return { value, secretValueEncrypted: row.secretValueEncrypted, updatedAt: row.updatedAt }
  }

  async upsert(
    key: string,
    value: Record<string, unknown>,
    secretValueEncrypted: Buffer | null,
    trx?: TransactionClientContract
  ): Promise<void> {
    await this.instanceSettingRepository.upsert({ key, value, secretValueEncrypted }, trx)
  }

  async remove(key: string, trx?: TransactionClientContract): Promise<boolean> {
    return this.instanceSettingRepository.deleteByKey(key, trx)
  }
}
