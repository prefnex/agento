import { BaseTransformer } from '@adonisjs/core/transformers'
import type { SystemCheckResult } from '#services/system/system_health_service'
import type { UpdateCheckResult } from '#services/system/update_check_service'

export type SystemCheckData = SystemCheckResult

export type SystemSettingsResource = {
  checks: SystemCheckResult[]
  updateInfo?: UpdateCheckResult | null
  currentVersion?: string
}

export type SystemSettingsData = {
  checks: SystemCheckData[]
  currentVersion?: string
  updateInfo?: UpdateCheckResult | null
}

/**
 * Serializes the System status settings section (K059, K075): the live
 * prerequisite checks and cached release version info for the instance
 * admin. Never exposes probe internals or secret material (P009, WEB-52).
 */
export default class SystemSettingsTransformer extends BaseTransformer<SystemSettingsResource> {
  toObject(): SystemSettingsData {
    return {
      checks: this.resource.checks.map((check) => ({
        key: check.key,
        labelKey: check.labelKey,
        status: check.status,
        detailKey: check.detailKey,
        detailParams: check.detailParams ? { ...check.detailParams } : undefined,
        actionRoute: check.actionRoute,
      })),
      currentVersion: this.resource.currentVersion,
      updateInfo: this.resource.updateInfo ?? null,
    }
  }
}
