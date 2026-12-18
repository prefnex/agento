import { BaseTransformer } from '@adonisjs/core/transformers'
import type { AdminExtensionPage } from '#contracts/extensions/admin_extensions'
import type { AssistantDefaults } from '#services/settings/assistant_defaults_settings_service'

export interface AdminAssistantPresetResource {
  id: string
  kind: 'personality' | 'style'
  label: { ar: string; en: string }
  instructions: string
  enabled: boolean
  sortOrder: number
}

export interface AdminAssistantPresetsResource {
  presets: AdminAssistantPresetResource[]
  defaults: AssistantDefaults
  mailConfigured: boolean
  extensionPages: AdminExtensionPage[]
}

export interface AdminAssistantPresetsData {
  presets: AdminAssistantPresetResource[]
  defaults: AssistantDefaults
  mailConfigured: boolean
  extensionPages: AdminExtensionPage[]
}

/**
 * Serializes the admin assistant-presets screen props (WEB-20), including
 * the `mailConfigured`/`extensionPages` pair `AdminLayout` reads.
 */
export default class AdminAssistantPresetsTransformer extends BaseTransformer<AdminAssistantPresetsResource> {
  toObject(): AdminAssistantPresetsData {
    return {
      presets: this.resource.presets.map((preset) => ({ ...preset, label: { ...preset.label } })),
      defaults: { ...this.resource.defaults },
      mailConfigured: this.resource.mailConfigured,
      extensionPages: this.resource.extensionPages.map((page) => ({ ...page })),
    }
  }
}
