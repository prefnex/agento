import { inject } from '@adonisjs/core'
import InstanceSettingStoreService from '#services/settings/instance_setting_store_service'

/** `{ "maxMinutes": 15, "maxSteps": 150 }`, each one optional. */
export const SCREEN_CONTROL_LIMITS_KEY = 'screen_control_limits'

/** The same for work sessions (P027 WRK-04, T307 CW-02). */
export const COMPUTER_WORK_LIMITS_KEY = 'computer_work_limits'

export interface ScreenControlLimits {
  maxMinutes: number
  maxSteps: number
}

export const DEFAULT_SCREEN_CONTROL_LIMITS: ScreenControlLimits = { maxMinutes: 15, maxSteps: 150 }

export const DEFAULT_COMPUTER_WORK_LIMITS: ScreenControlLimits = { maxMinutes: 60, maxSteps: 400 }

function boundedInt(value: unknown, fallback: number, max: number): number {
  return typeof value === 'number' && Number.isInteger(value) && value >= 1 && value <= max
    ? value
    : fallback
}

/** The limits of one screen control session (P026 SCN-11, T306 DC-13), read for each one. */
@inject()
export default class ScreenControlSettingsService {
  constructor(private store: InstanceSettingStoreService) {}

  getLimits(): Promise<ScreenControlLimits> {
    return this.read(SCREEN_CONTROL_LIMITS_KEY, DEFAULT_SCREEN_CONTROL_LIMITS, 120, 1000)
  }

  getWorkLimits(): Promise<ScreenControlLimits> {
    return this.read(COMPUTER_WORK_LIMITS_KEY, DEFAULT_COMPUTER_WORK_LIMITS, 480, 3000)
  }

  private async read(
    key: string,
    defaults: ScreenControlLimits,
    mostMinutes: number,
    mostSteps: number
  ): Promise<ScreenControlLimits> {
    const setting = await this.store.read(key)
    const value = setting?.value
    return {
      maxMinutes: boundedInt(value?.maxMinutes, defaults.maxMinutes, mostMinutes),
      maxSteps: boundedInt(value?.maxSteps, defaults.maxSteps, mostSteps),
    }
  }
}
