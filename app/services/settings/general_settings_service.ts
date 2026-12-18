import { inject } from '@adonisjs/core'
import db from '@adonisjs/lucid/services/db'
import InstanceSettingRepository from '#repositories/settings/instance_setting_repository'
import ActivityService from '#services/activity/activity_service'
import type { Actor } from '#services/actor'
import { generalSettingsValidator } from '#validators/settings/instance_settings_validators'

const GENERAL_SETTING_KEY = 'general'
const CACHE_TTL_MS = 15_000

export interface GeneralSettings {
  productName: string
}

const DEFAULT_GENERAL_SETTINGS: GeneralSettings = {
  productName: 'Agento',
}

function normalizeGeneralSettings(raw: unknown): GeneralSettings {
  if (!raw || typeof raw !== 'object') {
    return { ...DEFAULT_GENERAL_SETTINGS }
  }

  const value = raw as Record<string, unknown>
  const productName =
    typeof value.productName === 'string' && value.productName.trim()
      ? value.productName.trim()
      : DEFAULT_GENERAL_SETTINGS.productName

  return { productName }
}

/**
 * Instance-level general settings (OVR-04). The cached read backs the
 * shared `productName` Inertia prop, so it must stay cheap: a short
 * in-memory cache (cleared on save, matching `MailSettingsService`).
 * The cache is class-level so transient container instances share it.
 */
@inject()
export default class GeneralSettingsService {
  private static cached: { expiresAt: number; settings: GeneralSettings } | null = null

  constructor(
    private instanceSettingRepository: InstanceSettingRepository,
    private activityService: ActivityService
  ) {}

  clearCache(): void {
    GeneralSettingsService.cached = null
  }

  async getSettings(): Promise<GeneralSettings> {
    const now = Date.now()
    const cached = GeneralSettingsService.cached
    if (cached && cached.expiresAt > now) {
      return { ...cached.settings }
    }

    const row = await this.instanceSettingRepository.findByKey(GENERAL_SETTING_KEY)
    const settings = normalizeGeneralSettings(row?.value)
    GeneralSettingsService.cached = { expiresAt: now + CACHE_TTL_MS, settings }
    return { ...settings }
  }

  async getProductName(): Promise<string> {
    const settings = await this.getSettings()
    return settings.productName
  }

  async save(actor: Actor, input: { productName: string }): Promise<GeneralSettings> {
    const validated = await generalSettingsValidator.validate(input)

    const value: GeneralSettings = {
      productName: validated.productName,
    }

    await db.transaction(async (trx) => {
      await this.instanceSettingRepository.upsert(
        {
          key: GENERAL_SETTING_KEY,
          value: value as unknown as Record<string, unknown>,
          secretValueEncrypted: null,
        },
        trx
      )

      await this.activityService.append(
        actor,
        {
          action: 'settings.general_updated',
          params: { productName: value.productName },
          decisionSource: 'user',
          result: 'success',
        },
        trx
      )

      trx.after('commit', () => {
        this.clearCache()
      })
    })

    this.clearCache()
    GeneralSettingsService.cached = {
      expiresAt: Date.now() + CACHE_TTL_MS,
      settings: { ...value },
    }
    return value
  }
}
