import { inject } from '@adonisjs/core'
import InstanceSettingStoreService from '#services/settings/instance_setting_store_service'

/**
 * Instance keys for isolated execution limits (EX-16/SCL-08 seam):
 *
 * - `exec_max_concurrent` — max exec dispatches in flight per worker
 *   process (the dispatcher-side concurrency cap; executor pools per
 *   kind land with their first consumers).
 * - `exec_timeout_seconds` — per-request exec deadline in seconds,
 *   read by the dispatcher and sent to the executor with the request.
 *
 * Each key's value is `{ "value": <number> }` in `instance_settings`;
 * anything missing or out of range falls back to the code default
 * (RunLimitSettings precedent). Read fresh on every dispatch — never
 * cached (DAC-45).
 */
export const EXEC_MAX_CONCURRENT_KEY = 'exec_max_concurrent'
export const EXEC_TIMEOUT_SECONDS_KEY = 'exec_timeout_seconds'

export interface ExecSettings {
  maxConcurrent: number
  timeoutMs: number
}

export const DEFAULT_EXEC_SETTINGS: ExecSettings = {
  maxConcurrent: 2,
  timeoutMs: 30_000,
}

function boundedInt(value: unknown, fallback: number, min: number, max: number): number {
  return typeof value === 'number' && Number.isInteger(value) && value >= min && value <= max
    ? value
    : fallback
}

@inject()
export default class ExecSettingsService {
  constructor(private store: InstanceSettingStoreService) {}

  async getSettings(): Promise<ExecSettings> {
    const [concurrentRow, timeoutRow] = await Promise.all([
      this.store.read(EXEC_MAX_CONCURRENT_KEY),
      this.store.read(EXEC_TIMEOUT_SECONDS_KEY),
    ])
    return {
      maxConcurrent: boundedInt(
        concurrentRow?.value.value,
        DEFAULT_EXEC_SETTINGS.maxConcurrent,
        1,
        64
      ),
      timeoutMs:
        boundedInt(timeoutRow?.value.value, DEFAULT_EXEC_SETTINGS.timeoutMs / 1000, 1, 600) * 1000,
    }
  }
}
