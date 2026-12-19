import { inject } from '@adonisjs/core'
import InstanceSettingRepository from '#repositories/settings/instance_setting_repository'

const RUN_LIMIT_SETTING_KEY = 'assistant_run_limits'

export interface RunLimitSettings {
  /** Max model + tool steps in one turn (AG-16). */
  maxStepsPerTurn: number
  /** Max total tokens (input + output) across one turn's model calls. */
  maxTokensPerTurn: number
  /** Wall-clock budget for one turn in milliseconds. */
  turnTimeoutMs: number
  /** Per-tool-call execution timeout in milliseconds (AG-18). */
  toolTimeoutMs: number
}

/**
 * Code defaults for the AG-16 per-turn limits (TSK-15 leaves the numbers
 * to the admin panel; no numeric defaults exist in T301/P012, so these
 * are the K039 starting values): 12 steps, 200k tokens, 3 minutes per
 * turn, 30s per tool call. Instance settings under the
 * `assistant_run_limits` key override them field by field; anything
 * missing or out of range falls back to the default (LifecycleSettings
 * precedent). Read fresh on every turn — never cached (DAC-45).
 */
export const DEFAULT_RUN_LIMIT_SETTINGS: RunLimitSettings = {
  maxStepsPerTurn: 12,
  maxTokensPerTurn: 200_000,
  turnTimeoutMs: 180_000,
  toolTimeoutMs: 30_000,
}

function boundedInt(value: unknown, fallback: number, min: number, max: number): number {
  return typeof value === 'number' && Number.isInteger(value) && value >= min && value <= max
    ? value
    : fallback
}

function normalizeRunLimits(raw: unknown): RunLimitSettings {
  if (!raw || typeof raw !== 'object') {
    return { ...DEFAULT_RUN_LIMIT_SETTINGS }
  }
  const value = raw as Record<string, unknown>
  return {
    maxStepsPerTurn: boundedInt(
      value.maxStepsPerTurn,
      DEFAULT_RUN_LIMIT_SETTINGS.maxStepsPerTurn,
      1,
      200
    ),
    maxTokensPerTurn: boundedInt(
      value.maxTokensPerTurn,
      DEFAULT_RUN_LIMIT_SETTINGS.maxTokensPerTurn,
      1_000,
      10_000_000
    ),
    turnTimeoutMs: boundedInt(
      value.turnTimeoutMs,
      DEFAULT_RUN_LIMIT_SETTINGS.turnTimeoutMs,
      1_000,
      3_600_000
    ),
    toolTimeoutMs: boundedInt(
      value.toolTimeoutMs,
      DEFAULT_RUN_LIMIT_SETTINGS.toolTimeoutMs,
      100,
      600_000
    ),
  }
}

@inject()
export default class RunLimitSettingsService {
  constructor(private instanceSettingRepository: InstanceSettingRepository) {}

  async getSettings(): Promise<RunLimitSettings> {
    const row = await this.instanceSettingRepository.findByKey(RUN_LIMIT_SETTING_KEY)
    return normalizeRunLimits(row?.value)
  }
}
