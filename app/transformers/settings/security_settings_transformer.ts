import { BaseTransformer } from '@adonisjs/core/transformers'

export interface SecuritySettingsResource {
  reauthFresh: boolean
}

export interface SecuritySettingsData {
  reauthFresh: boolean
}

/**
 * Serializes the security-settings screen props (WEB-20).
 */
export default class SecuritySettingsTransformer extends BaseTransformer<SecuritySettingsResource> {
  toObject(): SecuritySettingsData {
    return {
      reauthFresh: this.resource.reauthFresh,
    }
  }
}
