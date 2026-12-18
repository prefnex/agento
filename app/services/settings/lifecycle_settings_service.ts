import { inject } from '@adonisjs/core'
import db from '@adonisjs/lucid/services/db'
import InstanceSettingRepository from '#repositories/settings/instance_setting_repository'
import ActivityService from '#services/activity/activity_service'
import type { Actor } from '#services/actor'
import { lifecycleSettingsValidator } from '#validators/settings/instance_settings_validators'

const LIFECYCLE_SETTING_KEY = 'lifecycle'

export interface LifecycleSettings {
  closureGraceDays: number
}

const DEFAULT_LIFECYCLE_SETTINGS: LifecycleSettings = {
  closureGraceDays: 30,
}

function normalizeLifecycleSettings(raw: unknown): LifecycleSettings {
  if (!raw || typeof raw !== 'object') {
    return { ...DEFAULT_LIFECYCLE_SETTINGS }
  }

  const value = raw as Record<string, unknown>
  const days = value.closureGraceDays
  return {
    closureGraceDays:
      typeof days === 'number' && Number.isInteger(days) && days >= 1 && days <= 365
        ? days
        : DEFAULT_LIFECYCLE_SETTINGS.closureGraceDays,
  }
}

/**
 * Instance-level account lifecycle settings (ACC-12): how long a closed
 * account stays reopenable before its data is purged. Read fresh from
 * `instance_settings` on every decision — the grace period decides
 * whether a reopen is still allowed, so it is never cached (DAC-45).
 */
@inject()
export default class LifecycleSettingsService {
  constructor(
    private instanceSettingRepository: InstanceSettingRepository,
    private activityService: ActivityService
  ) {}

  async getSettings(): Promise<LifecycleSettings> {
    const row = await this.instanceSettingRepository.findByKey(LIFECYCLE_SETTING_KEY)
    return normalizeLifecycleSettings(row?.value)
  }

  async getClosureGraceDays(): Promise<number> {
    const settings = await this.getSettings()
    return settings.closureGraceDays
  }

  async save(actor: Actor, input: { closureGraceDays: number }): Promise<LifecycleSettings> {
    const validated = await lifecycleSettingsValidator.validate(input)

    const value: LifecycleSettings = {
      closureGraceDays: validated.closureGraceDays,
    }

    await db.transaction(async (trx) => {
      await this.instanceSettingRepository.upsert(
        {
          key: LIFECYCLE_SETTING_KEY,
          value: value as unknown as Record<string, unknown>,
          secretValueEncrypted: null,
        },
        trx
      )

      await this.activityService.append(
        actor,
        {
          action: 'settings.lifecycle_updated',
          params: { closureGraceDays: value.closureGraceDays },
          decisionSource: 'user',
          result: 'success',
        },
        trx
      )
    })

    return value
  }
}
