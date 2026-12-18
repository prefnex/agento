import { BaseTransformer } from '@adonisjs/core/transformers'
import type { AdminExtensionPage } from '#contracts/extensions/admin_extensions'
import type { InstanceThemeSettings } from '#services/settings/theme_settings_service'

export interface AdminAppearanceResource {
  theme: InstanceThemeSettings
  mailConfigured: boolean
  extensionPages: AdminExtensionPage[]
}

export interface AdminAppearanceData {
  theme: InstanceThemeSettings
  mailConfigured: boolean
  extensionPages: AdminExtensionPage[]
}

/**
 * Serializes the admin Appearance screen props (WEB-20), including the
 * `mailConfigured`/`extensionPages` pair `AdminLayout` reads.
 */
export default class AdminAppearanceTransformer extends BaseTransformer<AdminAppearanceResource> {
  toObject(): AdminAppearanceData {
    const theme = this.resource.theme
    return {
      theme: {
        default: { ...theme.default },
        custom: theme.custom ? { ...theme.custom } : null,
        customAccent: theme.customAccent ? { ...theme.customAccent } : null,
        allow: {
          userChoice: theme.allow.userChoice,
          accents: [...theme.allow.accents],
          presets: [...theme.allow.presets],
        },
      },
      mailConfigured: this.resource.mailConfigured,
      extensionPages: this.resource.extensionPages.map((page) => ({ ...page })),
    }
  }
}
