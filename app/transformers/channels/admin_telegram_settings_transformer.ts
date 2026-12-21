import { BaseTransformer } from '@adonisjs/core/transformers'
import type { AdminExtensionPage } from '#contracts/extensions/admin_extensions'
import type {
  PublicTelegramSettings,
  PublicTelegramWebhookStatus,
} from '#services/channels/telegram_config_service'
import type { TelegramWebhookFailureReason } from '#contracts/telegram_webhook_client'

export type { PublicTelegramWebhookStatus }

export interface AdminTelegramSettingsResource {
  telegram: PublicTelegramSettings
  mailConfigured: boolean
  extensionPages: AdminExtensionPage[]
}

export type AdminTelegramSettingsData = {
  configured: boolean
  hasBotToken: boolean
  botTokenSource: 'dashboard' | 'env' | null
  hasWebhookSecret: boolean
  webhookSecretSource: 'dashboard' | 'env' | null
  botUsername: string | null
  connectionStatus: 'ok' | 'failed' | null
  updatedAt: string | null
  webhookUrl: string
  mode: 'webhook' | 'polling'
  webhook: PublicTelegramWebhookStatus | null
  webhookError: TelegramWebhookFailureReason | null
  mailConfigured: boolean
  extensionPages: AdminExtensionPage[]
}

/**
 * Serializes the admin Channels screen props (WEB-20). Rebuilt field
 * by field from the secret-free public status so token/secret values
 * can never leave the server — only presence booleans and sources
 * (WEB-52, SCR-05). `mailConfigured`/`extensionPages` ride along for
 * the shared AdminLayout.
 */
export default class AdminTelegramSettingsTransformer extends BaseTransformer<AdminTelegramSettingsResource> {
  toObject(): AdminTelegramSettingsData {
    const { telegram } = this.resource
    return {
      configured: telegram.configured,
      hasBotToken: telegram.hasBotToken,
      botTokenSource: telegram.botTokenSource,
      hasWebhookSecret: telegram.hasWebhookSecret,
      webhookSecretSource: telegram.webhookSecretSource,
      botUsername: telegram.botUsername,
      connectionStatus: telegram.connectionStatus,
      updatedAt: telegram.updatedAt,
      webhookUrl: telegram.webhookUrl,
      mode: telegram.mode,
      webhook: telegram.webhook ? { ...telegram.webhook } : null,
      webhookError: telegram.webhookError,
      mailConfigured: this.resource.mailConfigured,
      extensionPages: this.resource.extensionPages.map((page) => ({ ...page })),
    }
  }
}
