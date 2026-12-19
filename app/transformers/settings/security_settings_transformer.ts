import { BaseTransformer } from '@adonisjs/core/transformers'
import type { PasskeyData } from '#transformers/account/passkey_transformer'
import type { UserDeviceData } from '#transformers/account/user_device_transformer'

export type TwoFactorSetupDisplay = {
  qrSvg: string
  manualSecret: string
}

/**
 * Vault key lifecycle status (K048): rotation progress derived from
 * row counts, plus whether vault files exist for this user (gates the
 * ENC-21 re-encryption choice). Counts only — never key material.
 */
export type VaultKeyStatusData = {
  rotationState: 'idle' | 'rotating'
  rotationDone: number
  rotationTotal: number
  hasVaultFiles: boolean
}

export interface SecuritySettingsResource {
  reauthFresh: boolean
  twoFactorEnabled: boolean
  remainingRecoveryCodes: number
  twoFactorMandatory: boolean
  twoFactorSetup: TwoFactorSetupDisplay | null
  twoFactorRecoveryCodes: string[] | null
  passkeys: PasskeyData[]
  devices: UserDeviceData[]
  vaultKey: VaultKeyStatusData
}

export type SecuritySettingsData = {
  reauthFresh: boolean
  twoFactorEnabled: boolean
  remainingRecoveryCodes: number
  twoFactorMandatory: boolean
  twoFactorSetup: TwoFactorSetupDisplay | null
  twoFactorRecoveryCodes: string[] | null
  passkeys: PasskeyData[]
  hasPasskeys: boolean
  devices: UserDeviceData[]
  vaultKey: VaultKeyStatusData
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
      devices: this.resource.devices.map((device) => ({ ...device })),
      vaultKey: { ...this.resource.vaultKey },
    }
  }
}
