import { BaseTransformer } from '@adonisjs/core/transformers'

export type PrivacyExportData = {
  state: 'idle' | 'pending' | 'ready'
  requestedAt: string | null
  /** K047-R2: instance `data_export_enabled` gate (default true). */
  available: boolean
}

export interface PrivacySettingsResource {
  autoMemory: boolean
  retentionDays: number | null
  retentionOptions: Array<number | null>
  retentionDefaultDays: number | null
  export: PrivacyExportData
}

export type PrivacySettingsData = {
  autoMemory: boolean
  retentionDays: number | null
  retentionOptions: Array<number | null>
  retentionDefaultDays: number | null
  export: PrivacyExportData
}

/**
 * Serializes the Privacy & data section props (K047, screens
 * §3.12): the shared auto-save pref, the current retention pick
 * (instance default layered by the service when unset), the
 * instance-configured options, and the export state.
 */
export default class PrivacySettingsTransformer extends BaseTransformer<PrivacySettingsResource> {
  toObject(): PrivacySettingsData {
    return {
      autoMemory: this.resource.autoMemory,
      retentionDays: this.resource.retentionDays,
      retentionOptions: [...this.resource.retentionOptions],
      retentionDefaultDays: this.resource.retentionDefaultDays,
      export: { ...this.resource.export },
    }
  }
}
