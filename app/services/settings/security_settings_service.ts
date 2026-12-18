import { inject } from '@adonisjs/core'
import db from '@adonisjs/lucid/services/db'
import InstanceSettingRepository from '#repositories/settings/instance_setting_repository'
import ActivityService from '#services/activity/activity_service'
import type { Actor } from '#services/actor'
import { securitySettingsValidator } from '#validators/settings/instance_settings_validators'

const SECURITY_SETTING_KEY = 'security'

export interface SecuritySettings {
  requireTwoFactorForAll: boolean
}

const DEFAULT_SECURITY_SETTINGS: SecuritySettings = {
  requireTwoFactorForAll: false,
}

function normalizeSecuritySettings(raw: unknown): SecuritySettings {
  if (!raw || typeof raw !== 'object') {
    return { ...DEFAULT_SECURITY_SETTINGS }
  }

  const value = raw as Record<string, unknown>
  return {
    requireTwoFactorForAll:
      typeof value.requireTwoFactorForAll === 'boolean'
        ? value.requireTwoFactorForAll
        : DEFAULT_SECURITY_SETTINGS.requireTwoFactorForAll,
  }
}

/**
 * Instance-level security settings (ACC-08): whether two-factor
 * authentication is mandatory for every user. Deliberately NOT cached:
 * this flag decides whether requests are funnelled or allowed, and
 * DAC-45 forbids caching anything that decides access — it is read from
 * `instance_settings` on every decision (unlike the display settings in
 * `GeneralSettingsService`, where a short cache is harmless).
 */
@inject()
export default class SecuritySettingsService {
  constructor(
    private instanceSettingRepository: InstanceSettingRepository,
    private activityService: ActivityService
  ) {}

  async getSettings(): Promise<SecuritySettings> {
    const row = await this.instanceSettingRepository.findByKey(SECURITY_SETTING_KEY)
    return normalizeSecuritySettings(row?.value)
  }

  async requireTwoFactorForAll(): Promise<boolean> {
    const settings = await this.getSettings()
    return settings.requireTwoFactorForAll
  }

  async save(actor: Actor, input: { requireTwoFactorForAll: boolean }): Promise<SecuritySettings> {
    const validated = await securitySettingsValidator.validate(input)

    const value: SecuritySettings = {
      requireTwoFactorForAll: validated.requireTwoFactorForAll,
    }

    await db.transaction(async (trx) => {
      await this.instanceSettingRepository.upsert(
        {
          key: SECURITY_SETTING_KEY,
          value: value as unknown as Record<string, unknown>,
          secretValueEncrypted: null,
        },
        trx
      )

      await this.activityService.append(
        actor,
        {
          action: 'settings.security_updated',
          params: { requireTwoFactorForAll: value.requireTwoFactorForAll },
          decisionSource: 'user',
          result: 'success',
        },
        trx
      )
    })

    return value
  }
}
