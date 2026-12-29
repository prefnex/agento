import { inject } from '@adonisjs/core'
import type { HttpContext } from '@adonisjs/core/http'
import { appActor } from '#controllers/api/v1/app_actor'
import AccountLifecycleService from '#services/account/account_lifecycle_service'
import AccountService from '#services/account/account_service'
import ApiSignInService from '#services/account/api_sign_in_service'
import CredentialChangeService from '#services/account/credential_change_service'
import ReauthService from '#services/account/reauth_service'
import SettingsDataService from '#services/settings/settings_data_service'
import { pauseAssistantValidator } from '#validators/account/lifecycle_validators'
import { changeEmailValidator } from '#validators/account/password_validators'
import { updateProfileValidator } from '#validators/user'

@inject()
export default class AccountSettingsController {
  constructor(
    private settings: SettingsDataService,
    private accounts: AccountService,
    private lifecycle: AccountLifecycleService,
    private credentials: CredentialChangeService,
    private signIn: ApiSignInService,
    private reauth: ReauthService
  ) {}

  private async assertIdentityConfirmed({ auth }: HttpContext) {
    const { reauthenticatedAt } = await this.signIn.deviceState(auth.getUserOrFail())
    this.reauth.assertFresh(reauthenticatedAt)
  }

  async show(ctx: HttpContext) {
    await appActor(ctx)
    const user = ctx.auth.getUserOrFail()
    const account = await this.settings.accountData(user, await this.signIn.deviceState(user))
    const { fullName, email, locale, timezone } = user
    return ctx.serialize({ ...account, profile: { fullName, email, locale, timezone } })
  }

  async update(ctx: HttpContext) {
    const actor = await appActor(ctx)
    await this.accounts.updateProfile(
      actor,
      await ctx.request.validateUsing(updateProfileValidator)
    )
    return ctx.response.noContent()
  }

  async pause(ctx: HttpContext) {
    const actor = await appActor(ctx)
    const { duration } = await ctx.request.validateUsing(pauseAssistantValidator)
    const { pausedUntil } = await this.lifecycle.pauseFor(actor, duration)
    return ctx.serialize({ pausedUntil: pausedUntil?.toISO() ?? null })
  }

  async resume(ctx: HttpContext) {
    await this.lifecycle.resumeAssistant(await appActor(ctx))
    return ctx.response.noContent()
  }

  /** Signs every device out, this one too. Signing in again offers to reopen it (ACC-12). */
  async close(ctx: HttpContext) {
    const actor = await appActor(ctx)
    await this.assertIdentityConfirmed(ctx)
    await this.lifecycle.closeAccount(actor)
    return ctx.response.noContent()
  }

  async changeEmail(ctx: HttpContext) {
    const actor = await appActor(ctx)
    await this.assertIdentityConfirmed(ctx)
    const { newEmail } = await ctx.request.validateUsing(changeEmailValidator)
    await this.credentials.requestEmailChange(actor, newEmail)
    return ctx.response.status(202)
  }
}
