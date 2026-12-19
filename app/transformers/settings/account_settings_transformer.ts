import { BaseTransformer } from '@adonisjs/core/transformers'
import type { UserStatus } from '#contracts/user_status'

export interface AccountSettingsResource {
  timezones: string[]
  reauthFresh: boolean
  mailConfigured: boolean
  hasPasskeys: boolean
  status: UserStatus
  pausedUntil: string | null
  closureGraceDays: number
}

export type AccountSettingsData = {
  timezones: string[]
  reauthFresh: boolean
  mailConfigured: boolean
  hasPasskeys: boolean
  status: UserStatus
  pausedUntil: string | null
  closureGraceDays: number
}

/**
 * Serializes the account-settings screen props (WEB-20). The Telegram
 * linking block moved to the dedicated Channels section (K060) with
 * its own transformer; the account section is profile/lifecycle only.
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
    }
  }
}
