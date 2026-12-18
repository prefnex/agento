import { BaseTransformer } from '@adonisjs/core/transformers'

export interface AccountSettingsResource {
  timezones: string[]
  reauthFresh: boolean
  mailConfigured: boolean
  hasPasskeys: boolean
}

export interface AccountSettingsData {
  timezones: string[]
  reauthFresh: boolean
  mailConfigured: boolean
  hasPasskeys: boolean
}

/**
 * Serializes the account-settings screen props (WEB-20).
 */
export default class AccountSettingsTransformer extends BaseTransformer<AccountSettingsResource> {
  toObject(): AccountSettingsData {
    return {
      timezones: [...this.resource.timezones],
      reauthFresh: this.resource.reauthFresh,
      mailConfigured: this.resource.mailConfigured,
      hasPasskeys: this.resource.hasPasskeys,
    }
  }
}
