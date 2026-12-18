import { inject } from '@adonisjs/core'
import db from '@adonisjs/lucid/services/db'
import type { TransactionClientContract } from '@adonisjs/lucid/types/database'
import InstanceSettingRepository from '#repositories/settings/instance_setting_repository'
import ActivityService from '#services/activity/activity_service'
import type { Actor } from '#services/actor'
import { legalSettingsValidator } from '#validators/settings/legal_settings_validator'

const LEGAL_SETTING_KEY = 'legal'

export interface LegalSettings {
  minimumAge: number
  requireTerms: boolean
  termsVersion: string | null
  termsUrl: string | null
  privacyUrl: string | null
  changeSummary: { ar: string; en: string } | null
}

const DEFAULT_LEGAL_SETTINGS: LegalSettings = {
  minimumAge: 18,
  requireTerms: false,
  termsVersion: null,
  termsUrl: null,
  privacyUrl: null,
  changeSummary: null,
}

function nonEmptyString(value: unknown): string | null {
  return typeof value === 'string' && value.trim() ? value.trim() : null
}

function normalizeLegalSettings(raw: unknown): LegalSettings {
  if (!raw || typeof raw !== 'object') {
    return { ...DEFAULT_LEGAL_SETTINGS }
  }

  const value = raw as Record<string, unknown>
  const minimumAge =
    typeof value.minimumAge === 'number' &&
    Number.isInteger(value.minimumAge) &&
    value.minimumAge >= 1 &&
    value.minimumAge <= 120
      ? value.minimumAge
      : DEFAULT_LEGAL_SETTINGS.minimumAge

  const summaryAr = nonEmptyString((value.changeSummary as Record<string, unknown>)?.ar)
  const summaryEn = nonEmptyString((value.changeSummary as Record<string, unknown>)?.en)

  return {
    minimumAge,
    requireTerms: value.requireTerms === true,
    termsVersion: nonEmptyString(value.termsVersion),
    termsUrl: nonEmptyString(value.termsUrl),
    privacyUrl: nonEmptyString(value.privacyUrl),
    changeSummary: summaryAr && summaryEn ? { ar: summaryAr, en: summaryEn } : null,
  }
}

@inject()
export default class LegalSettingsService {
  constructor(
    private instanceSettingRepository: InstanceSettingRepository,
    private activityService: ActivityService
  ) {}

  async getSettings(trx?: TransactionClientContract): Promise<LegalSettings> {
    const row = await this.instanceSettingRepository.findByKey(LEGAL_SETTING_KEY, trx)
    return normalizeLegalSettings(row?.value)
  }

  async saveSettings(actor: Actor, input: LegalSettings): Promise<LegalSettings> {
    const validated = await legalSettingsValidator.validate(input)

    const value: LegalSettings = {
      minimumAge: validated.minimumAge,
      requireTerms: validated.requireTerms,
      termsVersion: validated.termsVersion ?? null,
      termsUrl: validated.termsUrl ?? null,
      privacyUrl: validated.privacyUrl ?? null,
      changeSummary: validated.changeSummary ?? null,
    }

    await db.transaction(async (trx) => {
      await this.instanceSettingRepository.upsert(
        {
          key: LEGAL_SETTING_KEY,
          value: value as unknown as Record<string, unknown>,
          secretValueEncrypted: null,
        },
        trx
      )

      await this.activityService.append(
        actor,
        {
          action: 'settings.legal_updated',
          params: {
            minimumAge: value.minimumAge,
            requireTerms: value.requireTerms,
            ...(value.termsVersion ? { termsVersion: value.termsVersion } : {}),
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
