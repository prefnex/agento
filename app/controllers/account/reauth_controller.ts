import { inject } from '@adonisjs/core'
import type { HttpContext } from '@adonisjs/core/http'
import AccountPolicy from '#policies/account_policy'
import ReauthService from '#services/account/reauth_service'
import { reauthValidator } from '#validators/account/password_validators'

@inject()
export default class ReauthController {
  constructor(private reauth: ReauthService) {}

  async store(ctx: HttpContext) {
    await ctx.bouncer.with(AccountPolicy).authorize('manageOwnAccount')

    const { password } = await ctx.request.validateUsing(reauthValidator)
    const user = ctx.auth.getUserOrFail()

    // A wrong password throws the auth package's invalid-credentials error,
    // which redirects back with a translated flash error (like sign-in).
    const timestamp = await this.reauth.verifyPasswordForUser(user.id, password)
    ctx.session.put('reauthenticatedAt', timestamp)

    ctx.session.flash('success', ctx.i18n.t('auth.reauth.confirmed'))
    return ctx.response.redirect().back()
  }
}
