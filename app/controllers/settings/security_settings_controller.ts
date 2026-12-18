import { inject } from '@adonisjs/core'
import type { HttpContext } from '@adonisjs/core/http'
import AccountPolicy from '#policies/account_policy'
import CredentialChangeService from '#services/account/credential_change_service'
import PasswordResetService from '#services/account/password_reset_service'
import ReauthService from '#services/account/reauth_service'
import InvalidAuthTokenException from '#exceptions/account/invalid_auth_token_exception'
import { messagesForLocale } from '#services/i18n/page_messages'
import {
  changeEmailValidator,
  changePasswordValidator,
} from '#validators/account/password_validators'

@inject()
export default class SecuritySettingsController {
  constructor(
    private credentialChange: CredentialChangeService,
    private passwordReset: PasswordResetService,
    private reauth: ReauthService
  ) {}

  async show(ctx: HttpContext) {
    await ctx.bouncer.with(AccountPolicy).authorize('manageOwnAccount')

    // The re-auth dialog (auth.reauth.*) renders on this page too.
    const messages = {
      pageMessages: {
        ...messagesForLocale(ctx.i18n.locale, 'settings'),
        ...messagesForLocale(ctx.i18n.locale, 'auth'),
      },
    }

    return ctx.inertia.render('settings/security', {
      ...messages,
      reauthFresh: this.reauth.isFresh(ctx.session.get('reauthenticatedAt')),
      mailConfigured: await this.passwordReset.isAvailable(),
    })
  }

  async updatePassword(ctx: HttpContext) {
    await ctx.bouncer.with(AccountPolicy).authorize('manageOwnAccount')

    // IAM-14: sensitive credential changes require a fresh (≤15 min)
    // sign-in or re-authentication. Throws `ReauthRequiredException`,
    // handled by the exception handler (flash + redirect back).
    this.reauth.assertFresh(ctx.session.get('reauthenticatedAt'))

    const user = ctx.auth.getUserOrFail()
    const payload = await ctx.request.validateUsing(changePasswordValidator)

    await this.credentialChange.changePassword(
      { userId: user.id, via: 'dashboard' },
      payload.currentPassword,
      payload.password
    )

    ctx.session.flash('success', ctx.i18n.t('settings.security.passwordChanged'))
    return ctx.response.redirect().back()
  }

  async requestEmailChange(ctx: HttpContext) {
    await ctx.bouncer.with(AccountPolicy).authorize('manageOwnAccount')

    this.reauth.assertFresh(ctx.session.get('reauthenticatedAt'))

    const user = ctx.auth.getUserOrFail()
    const payload = await ctx.request.validateUsing(changeEmailValidator)

    await this.credentialChange.requestEmailChange(
      { userId: user.id, via: 'dashboard' },
      payload.newEmail
    )

    ctx.session.flash('success', ctx.i18n.t('settings.account.emailChangeRequested'))
    return ctx.response.redirect().back()
  }

  async confirmEmailChange(ctx: HttpContext) {
    const invalid = () => {
      ctx.session.flash('error', ctx.i18n.t('settings.account.emailChangeInvalidLink'))
      if (ctx.auth.user) {
        return ctx.response.redirect().withQs(false).toRoute('settings.account.show')
      }
      return ctx.response.redirect().withQs(false).toRoute('session.create')
    }

    if (!ctx.request.hasValidSignature()) {
      return invalid()
    }

    try {
      await this.credentialChange.confirmEmailChange(ctx.params.token as string)
    } catch (error) {
      if (error instanceof InvalidAuthTokenException) {
        return invalid()
      }
      throw error
    }

    ctx.session.flash('success', ctx.i18n.t('settings.account.emailChanged'))
    if (ctx.auth.user) {
      return ctx.response.redirect().withQs(false).toRoute('settings.account.show')
    }
    return ctx.response.redirect().withQs(false).toRoute('session.create')
  }
}
