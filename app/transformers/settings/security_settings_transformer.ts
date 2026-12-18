import { BaseTransformer } from '@adonisjs/core/transformers'
import type { PasskeyData } from '#transformers/account/passkey_transformer'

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
  passkeys: PasskeyData[]
}

export interface SecuritySettingsData {
  reauthFresh: boolean
  twoFactorEnabled: boolean
  remainingRecoveryCodes: number
  twoFactorMandatory: boolean
  twoFactorSetup: TwoFactorSetupDisplay | null
  twoFactorRecoveryCodes: string[] | null
  passkeys: PasskeyData[]
  hasPasskeys: boolean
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
      passkeys: this.resource.passkeys.map((passkey) => ({ ...passkey })),
      hasPasskeys: this.resource.passkeys.length > 0,
    }
  }
}
