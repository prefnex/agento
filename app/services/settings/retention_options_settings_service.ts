import { inject } from '@adonisjs/core'
import db from '@adonisjs/lucid/services/db'
import ActivityService from '#services/activity/activity_service'
import type { Actor } from '#services/actor'
import InstanceSettingStoreService from '#services/settings/instance_setting_store_service'
import {
  DEFAULT_MESSAGE_RETENTION_DAYS,
  MESSAGE_RETENTION_OPTIONS,
  MESSAGE_RETENTION_SETTING_KEY,
} from '#services/privacy/erasure_service'
import { retentionOptionsValidator } from '#validators/settings/instance_settings_validators'
import InvalidRetentionOptionsException from '#exceptions/privacy/invalid_retention_options_exception'

export interface RetentionOptionsSettings {
  options: Array<number | null>
  defaultDays: number | null
}

/** Instance setting gating the PRV-05 export request (K047-R2). */
export const DATA_EXPORT_ENABLED_SETTING_KEY = 'data_export_enabled'

const DEFAULT_RETENTION_OPTIONS_SETTINGS: RetentionOptionsSettings = {
  options: [...MESSAGE_RETENTION_OPTIONS],
  defaultDays: DEFAULT_MESSAGE_RETENTION_DAYS,
}

/**
 * Instance retention-options editor backing store (K047, PRV-07):
 * the super-admin configured `message_retention_options` list the
 * settings privacy section offers and the K046 purge honors. The
 * value shape is `{ options, defaultDays }`; `ErasureService` reads
 * the same key's `options` for the purge pick validation.
 */
@inject()
export default class RetentionOptionsSettingsService {
  constructor(
    private instanceSettings: InstanceSettingStoreService,
    private activity: ActivityService
  ) {}

  async getSettings(): Promise<RetentionOptionsSettings> {
    const row = await this.instanceSettings.read(MESSAGE_RETENTION_SETTING_KEY)
    const rawOptions = row?.value.options
    if (!Array.isArray(rawOptions) || rawOptions.length === 0) {
      return { ...DEFAULT_RETENTION_OPTIONS_SETTINGS, options: [...MESSAGE_RETENTION_OPTIONS] }
    }
    const options = rawOptions.filter(
      (option): option is number | null =>
        option === null || (typeof option === 'number' && Number.isInteger(option) && option > 0)
    )
    if (options.length === 0) {
      return { ...DEFAULT_RETENTION_OPTIONS_SETTINGS, options: [...MESSAGE_RETENTION_OPTIONS] }
    }
    const rawDefault = row?.value.defaultDays
    // K047-R3: the default must be a member of the options; fall
    // back to the first option, never a fabricated value.
    const defaultDays =
      typeof rawDefault === 'number' && Number.isInteger(rawDefault) && options.includes(rawDefault)
        ? rawDefault
        : (options[0] ?? null)
    return { options, defaultDays }
  }

  /**
   * Validates and persists the options list: ≤6 entries, integers
   * 1..3650 or null (forever), no duplicates, and the configured
   * default choice must be one of the listed values.
   */
  async save(
    actor: Actor,
    input: { options: Array<number | null>; defaultDays: number | null }
  ): Promise<RetentionOptionsSettings> {
    const validated = await retentionOptionsValidator.validate(input)
    const seen = new Set<string>()
    for (const option of validated.options) {
      const key = option === null ? 'forever' : String(option)
      if (seen.has(key)) {
        throw new InvalidRetentionOptionsException()
      }
      seen.add(key)
    }
    if (validated.defaultDays !== null && !validated.options.includes(validated.defaultDays)) {
      throw new InvalidRetentionOptionsException()
    }
    const value: RetentionOptionsSettings = {
      options: [...validated.options],
      defaultDays: validated.defaultDays,
    }
    await db.transaction(async (trx) => {
      await this.instanceSettings.upsert(
        MESSAGE_RETENTION_SETTING_KEY,
        value as unknown as Record<string, unknown>,
        null,
        trx
      )
      await this.activity.append(
        actor,
        {
          action: 'settings.retention_options_updated',
          decisionSource: 'instance_admin',
          result: 'success',
          service: 'settings',
          params: { optionsCount: value.options.length },
        },
        trx
      )
    })
    return value
  }

  /** PRV-05 availability (K047-R2): default true when unset. */
  async getDataExportEnabled(): Promise<boolean> {
    const row = await this.instanceSettings.read(DATA_EXPORT_ENABLED_SETTING_KEY)
    return row?.value.enabled !== false
  }

  async setDataExportEnabled(actor: Actor, enabled: boolean): Promise<void> {
    await db.transaction(async (trx) => {
      await this.instanceSettings.upsert(DATA_EXPORT_ENABLED_SETTING_KEY, { enabled }, null, trx)
      await this.activity.append(
        actor,
        {
          action: 'settings.data_export_availability_updated',
          decisionSource: 'instance_admin',
          result: 'success',
          service: 'settings',
          params: { enabled },
        },
        trx
      )
    })
  }
}
