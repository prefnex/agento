import { BaseTransformer } from '@adonisjs/core/transformers'
import type { UserStatus } from '#contracts/user_status'

export type TelegramIdentityData = {
  id: string
  displayName: string | null
  linkedAt: string
}

export type TelegramLinkCodeData = {
  code: string
  expiresAt: string
}

export interface AccountSettingsResource {
  timezones: string[]
  reauthFresh: boolean
  mailConfigured: boolean
  hasPasskeys: boolean
  status: UserStatus
  pausedUntil: string | null
  closureGraceDays: number
  telegramIdentity: TelegramIdentityData | null
  telegramBotUsername: string | null
  telegramLinkCode: TelegramLinkCodeData | null
}

export type AccountSettingsData = {
  timezones: string[]
  reauthFresh: boolean
  mailConfigured: boolean
  hasPasskeys: boolean
  status: UserStatus
  pausedUntil: string | null
  closureGraceDays: number
  telegramIdentity: TelegramIdentityData | null
  telegramBotUsername: string | null
  telegramLinkCode: TelegramLinkCodeData | null
}

/**
 * Serializes the account-settings screen props (WEB-20). The Telegram
 * link code rides here only on the render right after generation (the
 * flash pattern K018 recovery codes use); the linked identity summary
 * is the long-lived part.
 */
export default class AccountSettingsTransformer extends BaseTransformer<AccountSettingsResource> {
  toObject(): AccountSettingsData {
    return {
      timezones: [...this.resource.timezones],
      reauthFresh: this.resource.reauthFresh,
      mailConfigured: this.resource.mailConfigured,
      hasPasskeys: this.resource.hasPasskeys,
      status: this.resource.status,
      pausedUntil: this.resource.pausedUntil,
      closureGraceDays: this.resource.closureGraceDays,
      telegramIdentity: this.resource.telegramIdentity
        ? { ...this.resource.telegramIdentity }
        : null,
      telegramBotUsername: this.resource.telegramBotUsername,
      telegramLinkCode: this.resource.telegramLinkCode
        ? { ...this.resource.telegramLinkCode }
        : null,
    }
  }
}
