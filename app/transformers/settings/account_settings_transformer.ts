import { BaseTransformer } from '@adonisjs/core/transformers'

export interface AccountSettingsResource {
  timezones: string[]
}

export interface AccountSettingsData {
  timezones: string[]
}

/**
 * Serializes the account-settings screen props (WEB-20).
 */
export default class AccountSettingsTransformer extends BaseTransformer<AccountSettingsResource> {
  toObject(): AccountSettingsData {
    return {
      timezones: [...this.resource.timezones],
    }
  }
}
