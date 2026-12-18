import { BaseTransformer } from '@adonisjs/core/transformers'

export interface TwoFactorSetupDisplay {
  qrSvg: string
  manualSecret: string
}

export interface SecuritySettingsResource {
  reauthFresh: boolean
  twoFactorEnabled: boolean
  remainingRecoveryCodes: number
  twoFactorMandatory: boolean
  twoFactorSetup: TwoFactorSetupDisplay | null
  twoFactorRecoveryCodes: string[] | null
}

export interface SecuritySettingsData {
  reauthFresh: boolean
  twoFactorEnabled: boolean
  remainingRecoveryCodes: number
  twoFactorMandatory: boolean
  twoFactorSetup: TwoFactorSetupDisplay | null
  twoFactorRecoveryCodes: string[] | null
}

/**
 * Serializes the security-settings screen props (WEB-20).
 */
export default class SecuritySettingsTransformer extends BaseTransformer<SecuritySettingsResource> {
  toObject(): SecuritySettingsData {
    return {
      reauthFresh: this.resource.reauthFresh,
      twoFactorEnabled: this.resource.twoFactorEnabled,
      remainingRecoveryCodes: this.resource.remainingRecoveryCodes,
      twoFactorMandatory: this.resource.twoFactorMandatory,
      twoFactorSetup: this.resource.twoFactorSetup ? { ...this.resource.twoFactorSetup } : null,
      twoFactorRecoveryCodes: this.resource.twoFactorRecoveryCodes
        ? [...this.resource.twoFactorRecoveryCodes]
        : null,
    }
  }
}
