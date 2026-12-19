import { BaseTransformer } from '@adonisjs/core/transformers'
import type { AdminExtensionPage } from '#contracts/extensions/admin_extensions'
import type { GeneralSettings } from '#services/settings/general_settings_service'
import type { LegalSettings } from '#services/settings/legal_settings_service'
import type { PublicMailSettings } from '#services/settings/mail_settings_service'
import type { SecuritySettings } from '#services/settings/security_settings_service'
import type { LifecycleSettings } from '#services/settings/lifecycle_settings_service'
import type { RetentionOptionsSettings } from '#services/settings/retention_options_settings_service'
import type { TaskCaps } from '#services/tasks/task_planning_service'

export interface AdminInstanceSettingsResource {
  general: GeneralSettings
  registration: { open: boolean }
  legal: LegalSettings
  mail: PublicMailSettings
  mailConfigured: boolean
  security: SecuritySettings
  lifecycle: LifecycleSettings
  retentionOptions: RetentionOptionsSettings
  dataExportEnabled: boolean
  taskCaps: TaskCaps
  extensionPages: AdminExtensionPage[]
}

export interface AdminInstanceSettingsData {
  general: GeneralSettings
  registration: { open: boolean }
  legal: LegalSettings
  mail: PublicMailSettings
  mailConfigured: boolean
  security: SecuritySettings
  lifecycle: LifecycleSettings
  retentionOptions: RetentionOptionsSettings
  dataExportEnabled: boolean
  taskCaps: TaskCaps
  extensionPages: AdminExtensionPage[]
}

/**
 * Serializes the instance-admin screen props (WEB-20). The mail section is
 * rebuilt field by field so it can never expose the stored secret: only
 * `configured`, `source`, `hasSecret` and the non-secret settings leave the
 * server (EML-10, WEB-52).
 */
export default class AdminInstanceSettingsTransformer extends BaseTransformer<AdminInstanceSettingsResource> {
  toObject(): AdminInstanceSettingsData {
    return {
      general: this.resource.general,
      registration: this.resource.registration,
      legal: this.resource.legal,
      mail: this.publicMail(),
      mailConfigured: this.resource.mailConfigured,
      security: { ...this.resource.security },
      lifecycle: { ...this.resource.lifecycle },
      retentionOptions: {
        options: [...this.resource.retentionOptions.options],
        defaultDays: this.resource.retentionOptions.defaultDays,
      },
      dataExportEnabled: this.resource.dataExportEnabled,
      taskCaps: { ...this.resource.taskCaps },
      extensionPages: this.resource.extensionPages.map((page) => ({ ...page })),
    }
  }

  private publicMail(): PublicMailSettings {
    const mail = this.resource.mail
    if (!mail.configured) {
      return { configured: false }
    }

    return {
      configured: true,
      source: mail.source,
      hasSecret: mail.hasSecret,
      transport: mail.transport,
      fromName: mail.fromName,
      fromAddress: mail.fromAddress,
      ...(mail.host ? { host: mail.host } : {}),
      ...(mail.port !== undefined ? { port: mail.port } : {}),
      ...(mail.secure !== undefined ? { secure: mail.secure } : {}),
      ...(mail.user ? { user: mail.user } : {}),
      ...(mail.baseUrl ? { baseUrl: mail.baseUrl } : {}),
    }
  }
}
