import { inject } from '@adonisjs/core'
import type { HttpContext } from '@adonisjs/core/http'
import { appActor } from '#controllers/api/v1/app_actor'
import ApiSignInService from '#services/account/api_sign_in_service'
import SettingsDataService from '#services/settings/settings_data_service'

/** Every settings section in one answer, as the site shares them with its pages. */
@inject()
export default class SettingsController {
  constructor(
    private settings: SettingsDataService,
    private signIn: ApiSignInService
  ) {}

  async show(ctx: HttpContext) {
    await appActor(ctx)
    const user = ctx.auth.getUserOrFail()
    const device = await this.signIn.deviceState(user)
    const [account, security, assistant, appearance, approvals, secrets, privacy, channels] =
      await Promise.all([
        this.settings.accountData(user, device),
        this.settings.securityData(user, device),
        this.settings.assistantData(user, ctx.i18n.locale),
        this.settings.appearanceData(user),
        this.settings.approvalsData(user),
        this.settings.secretsData(user),
        this.settings.privacyData(user),
        this.settings.channelsData(user),
      ])
    const { twoFactorSetup, twoFactorRecoveryCodes, ...securityData } = security
    const { telegramLinkCode, ...channelsData } = channels
    const { fullName, email, locale, timezone } = user
    return ctx.serialize({
      account: { ...account, profile: { fullName, email, locale, timezone } },
      security: securityData,
      assistant,
      appearance,
      approvals,
      secrets,
      privacy,
      channels: channelsData,
    })
  }
}
