import { BaseTransformer } from '@adonisjs/core/transformers'
import type { SystemCheckResult } from '#services/system/system_health_service'

export type SystemCheckData = SystemCheckResult

export type SystemSettingsResource = {
  checks: SystemCheckResult[]
}

export type SystemSettingsData = {
  checks: SystemCheckData[]
}

/**
 * Serializes the System status settings section (K059): the live
 * prerequisite checks for the instance admin. Check results carry
 * status + localized detail keys + an optional fix route name only —
 * never probe internals or secret material (P009, WEB-52).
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
    }
  }
}
