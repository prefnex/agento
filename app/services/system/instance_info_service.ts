import { inject } from '@adonisjs/core'
import { API_VERSION } from '#config/api'
import AccountService from '#services/account/account_service'
import PasswordResetService from '#services/account/password_reset_service'
import GeneralSettingsService from '#services/settings/general_settings_service'
import LegalSettingsService from '#services/settings/legal_settings_service'

export interface InstanceInfo {
  name: string
  apiVersion: string
  registrationOpen: boolean
  mailConfigured: boolean
  minimumAge: number
  requireTerms: boolean
  termsVersion: string | null
  termsUrl: string | null
  privacyUrl: string | null
}

/**
 * What the app needs before anyone signs in. All of it is already
 * public on the site's sign-up and sign-in pages.
 */
@inject()
export default class InstanceInfoService {
  constructor(
    private general: GeneralSettingsService,
    private legal: LegalSettingsService,
    private accounts: AccountService,
    private passwordReset: PasswordResetService
  ) {}

  async getInfo(): Promise<InstanceInfo> {
    const legal = await this.legal.getSettings()
    return {
      name: await this.general.getProductName(),
      apiVersion: API_VERSION,
      registrationOpen: await this.accounts.isRegistrationAvailable(),
      mailConfigured: await this.passwordReset.isAvailable(),
      minimumAge: legal.minimumAge,
      requireTerms: Boolean(legal.requireTerms && legal.termsVersion),
      termsVersion: legal.termsVersion,
      termsUrl: legal.termsUrl,
      privacyUrl: legal.privacyUrl,
    }
  }
}
