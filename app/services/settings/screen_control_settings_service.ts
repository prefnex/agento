import { inject } from '@adonisjs/core'
import InstanceSettingStoreService from '#services/settings/instance_setting_store_service'

/** `{ "maxMinutes": 15, "maxSteps": 150 }`, each one optional. */
export const SCREEN_CONTROL_LIMITS_KEY = 'screen_control_limits'

export interface ScreenControlLimits {
  maxMinutes: number
  maxSteps: number
}

export const DEFAULT_SCREEN_CONTROL_LIMITS: ScreenControlLimits = { maxMinutes: 15, maxSteps: 150 }

function boundedInt(value: unknown, fallback: number, max: number): number {
  return typeof value === 'number' && Number.isInteger(value) && value >= 1 && value <= max
    ? value
    : fallback
}

/** The limits of one screen control session (P026 SCN-11, T306 DC-13), read for each one. */
@inject()
export default class ScreenControlSettingsService {
  constructor(private store: InstanceSettingStoreService) {}

  async getLimits(): Promise<ScreenControlLimits> {
    const setting = await this.store.read(SCREEN_CONTROL_LIMITS_KEY)
    const value = setting?.value
    const defaults = DEFAULT_SCREEN_CONTROL_LIMITS
    return {
      maxMinutes: boundedInt(value?.maxMinutes, defaults.maxMinutes, 120),
      maxSteps: boundedInt(value?.maxSteps, defaults.maxSteps, 1000),
    }
  }
}
