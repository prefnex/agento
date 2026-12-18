import { inject } from '@adonisjs/core'
import db from '@adonisjs/lucid/services/db'
import env from '#start/env'
import InstanceSettingRepository from '#repositories/settings/instance_setting_repository'
import ActivityService from '#services/activity/activity_service'
import type { Actor } from '#services/actor'
import { securitySettingsValidator } from '#validators/settings/instance_settings_validators'

const SECURITY_SETTING_KEY = 'security'

export interface SecuritySettings {
  requireTwoFactorForAll: boolean
  requireTwoFactorForAdmins: boolean
}

const DEFAULT_SECURITY_SETTINGS: SecuritySettings = {
  requireTwoFactorForAll: false,
  requireTwoFactorForAdmins: true,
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
    requireTwoFactorForAdmins:
      typeof value.requireTwoFactorForAdmins === 'boolean'
        ? value.requireTwoFactorForAdmins
        : DEFAULT_SECURITY_SETTINGS.requireTwoFactorForAdmins,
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

  /**
   * Whether the mandatory-2FA mandate is enforced at all (ACC-08).
   * Defaults to enforced; `TWO_FACTOR_MANDATE_ENABLED=false` bypasses
   * the funnel and the disable lockout, intended for development.
   */
  isMandateEnforced(): boolean {
    return env.get('TWO_FACTOR_MANDATE_ENABLED', true) !== false
  }

  /**
   * The single mandatory-2FA decision (ACC-08, as amended 2026-12-18):
   * enforced only when the env switch is on, and then when the instance
   * mandate covers everyone or the account is an instance admin whose
   * own mandate setting is still on. Read fresh from the database on
   * every call (DAC-45) — this decides access.
   */
  async isMandatoryForRole(role: string): Promise<boolean> {
    if (!this.isMandateEnforced()) {
      return false
    }

    const settings = await this.getSettings()
    return (
      settings.requireTwoFactorForAll ||
      (role === 'instance_admin' && settings.requireTwoFactorForAdmins)
    )
  }

  async save(
    actor: Actor,
    input: { requireTwoFactorForAll: boolean; requireTwoFactorForAdmins?: boolean }
  ): Promise<SecuritySettings> {
    const validated = await securitySettingsValidator.validate(input)
    const current = await this.getSettings()

    const value: SecuritySettings = {
      requireTwoFactorForAll: validated.requireTwoFactorForAll,
      requireTwoFactorForAdmins:
        validated.requireTwoFactorForAdmins ?? current.requireTwoFactorForAdmins,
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
          params: {
            requireTwoFactorForAll: value.requireTwoFactorForAll,
            requireTwoFactorForAdmins: value.requireTwoFactorForAdmins,
          },
          decisionSource: 'user',
          result: 'success',
        },
        trx
      )
    })

    return value
  }
}
