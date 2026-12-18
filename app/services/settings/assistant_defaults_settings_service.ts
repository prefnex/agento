import { inject } from '@adonisjs/core'
import db from '@adonisjs/lucid/services/db'
import type { TransactionClientContract } from '@adonisjs/lucid/types/database'
import InstanceSettingRepository from '#repositories/settings/instance_setting_repository'
import ActivityService from '#services/activity/activity_service'
import type { Actor } from '#services/actor'
import { assistantDefaultsValidator } from '#validators/personalization/assistant_validators'

const ASSISTANT_DEFAULTS_SETTING_KEY = 'assistant_defaults'

/**
 * Fixed starter preset ids seeded by the assistant_presets migration. The
 * code-constant fallback below points at them so provisioning works before
 * an admin ever saves the defaults card (K024-Q1=A); the migration and
 * these constants must agree.
 */
export const STARTER_PERSONALITY_PRESET_ID = '11111111-1111-7111-8111-111111111111'
export const STARTER_STYLE_PRESET_ID = '22222222-2222-7222-8222-222222222221'

export interface AssistantDefaults {
  defaultName: string
  defaultPersonalityPresetId: string | null
  defaultStylePresetId: string | null
  defaultAvatarPreset: string
  allowCustomDescription: boolean
  maxCustomDescriptionLength: number
}

const DEFAULT_ASSISTANT_DEFAULTS: AssistantDefaults = {
  defaultName: 'Assistant',
  defaultPersonalityPresetId: STARTER_PERSONALITY_PRESET_ID,
  defaultStylePresetId: STARTER_STYLE_PRESET_ID,
  defaultAvatarPreset: '',
  allowCustomDescription: true,
  maxCustomDescriptionLength: 500,
}

function presetIdOrFallback(value: unknown, fallback: string | null): string | null {
  if (value === null) {
    return null
  }
  return typeof value === 'string' && value.trim() ? value.trim() : fallback
}

function normalizeAssistantDefaults(raw: unknown): AssistantDefaults {
  if (!raw || typeof raw !== 'object') {
    return { ...DEFAULT_ASSISTANT_DEFAULTS }
  }

  const value = raw as Record<string, unknown>
  const maxLength = value.maxCustomDescriptionLength
  return {
    defaultName:
      typeof value.defaultName === 'string' && value.defaultName.trim()
        ? value.defaultName.trim()
        : DEFAULT_ASSISTANT_DEFAULTS.defaultName,
    defaultPersonalityPresetId: presetIdOrFallback(
      value.defaultPersonalityPresetId,
      DEFAULT_ASSISTANT_DEFAULTS.defaultPersonalityPresetId
    ),
    defaultStylePresetId: presetIdOrFallback(
      value.defaultStylePresetId,
      DEFAULT_ASSISTANT_DEFAULTS.defaultStylePresetId
    ),
    defaultAvatarPreset:
      typeof value.defaultAvatarPreset === 'string'
        ? value.defaultAvatarPreset
        : DEFAULT_ASSISTANT_DEFAULTS.defaultAvatarPreset,
    allowCustomDescription:
      typeof value.allowCustomDescription === 'boolean'
        ? value.allowCustomDescription
        : DEFAULT_ASSISTANT_DEFAULTS.allowCustomDescription,
    maxCustomDescriptionLength:
      typeof maxLength === 'number' &&
      Number.isInteger(maxLength) &&
      maxLength >= 1 &&
      maxLength <= 10000
        ? maxLength
        : DEFAULT_ASSISTANT_DEFAULTS.maxCustomDescriptionLength,
  }
}

/**
 * Instance-level assistant defaults and customization bounds (ACC-24,
 * ACC-27). Lives in the settings module because it owns the
 * `instance_settings` row (ARC-31); `PersonalizationService` resolves the
 * preset references and provisions profiles from these values.
 */
@inject()
export default class AssistantDefaultsSettingsService {
  constructor(
    private instanceSettingRepository: InstanceSettingRepository,
    private activityService: ActivityService
  ) {}

  async getSettings(trx?: TransactionClientContract): Promise<AssistantDefaults> {
    const row = await this.instanceSettingRepository.findByKey(ASSISTANT_DEFAULTS_SETTING_KEY, trx)
    return normalizeAssistantDefaults(row?.value)
  }

  async writeValue(
    value: AssistantDefaults,
    trx: TransactionClientContract
  ): Promise<AssistantDefaults> {
    await this.instanceSettingRepository.upsert(
      {
        key: ASSISTANT_DEFAULTS_SETTING_KEY,
        value: value as unknown as Record<string, unknown>,
        secretValueEncrypted: null,
      },
      trx
    )
    return value
  }

  async save(
    actor: Actor,
    input: AssistantDefaults,
    trx?: TransactionClientContract
  ): Promise<AssistantDefaults> {
    const validated = await assistantDefaultsValidator.validate(input)
    const value: AssistantDefaults = {
      defaultName: validated.defaultName,
      defaultPersonalityPresetId: validated.defaultPersonalityPresetId ?? null,
      defaultStylePresetId: validated.defaultStylePresetId ?? null,
      defaultAvatarPreset: validated.defaultAvatarPreset ?? '',
      allowCustomDescription: validated.allowCustomDescription,
      maxCustomDescriptionLength: validated.maxCustomDescriptionLength,
    }

    const write = async (client: TransactionClientContract) => {
      await this.writeValue(value, client)
      await this.activityService.append(
        actor,
        {
          action: 'settings.assistant_defaults_updated',
          params: {
            allowCustomDescription: value.allowCustomDescription,
            maxCustomDescriptionLength: value.maxCustomDescriptionLength,
          },
          decisionSource: 'user',
          result: 'success',
        },
        client
      )
    }

    if (trx) {
      await write(trx)
    } else {
      await db.transaction(write)
    }

    return value
  }
}
