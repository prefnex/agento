import { inject } from '@adonisjs/core'
import type { HttpContext } from '@adonisjs/core/http'
import PasswordResetService from '#services/account/password_reset_service'
import InvalidAuthTokenException from '#exceptions/account/invalid_auth_token_exception'
import { pageMessages } from '#services/i18n/page_messages'
import {
  forgotPasswordValidator,
  resetPasswordValidator,
} from '#validators/account/password_validators'

@inject()
export default class PasswordResetController {
  constructor(private passwordReset: PasswordResetService) {}

  /**
   * IAM-06/EML-09: without configured mail there is no reset flow at all, so
   * the forgot/reset pages answer `404` (the localized not-found page)
   * instead of revealing anything about accounts.
   */
  private async notFound(ctx: HttpContext) {
    if (ctx.request.accepts(['html', 'json', 'application/vnd.api+json']) === 'json') {
      return ctx.response.status(404).send({
        errors: [{ message: ctx.i18n.t('errors.pages.not_found.message') }],
      })
    }
    const page = await ctx.inertia.render('errors/not_found', {
      ...pageMessages(ctx.i18n, 'errors'),
    })
    return ctx.response.status(404).send(page)
  }

  async forgot(ctx: HttpContext) {
    if (!(await this.passwordReset.isAvailable())) {
      return this.notFound(ctx)
    }

    return ctx.inertia.render('auth/forgot_password', {
      ...pageMessages(ctx.i18n, 'auth'),
    })
  }

  async send(ctx: HttpContext) {
    if (!(await this.passwordReset.isAvailable())) {
      return this.notFound(ctx)
    }

    const { email } = await ctx.request.validateUsing(forgotPasswordValidator)
    // ACC-07: uniform response whether or not the email owns an account.
    await this.passwordReset.requestReset(email)

    ctx.session.flash('success', ctx.i18n.t('auth.forgotPassword.sent'))
    return ctx.response.redirect().back()
  }

  async edit(ctx: HttpContext) {
    if (!(await this.passwordReset.isAvailable())) {
      return this.notFound(ctx)
    }

    if (!ctx.request.hasValidSignature()) {
      ctx.session.flash('error', ctx.i18n.t('auth.resetPassword.invalidLink'))
      return ctx.response.redirect().withQs(false).toRoute('password_reset.forgot')
    }

    return ctx.inertia.render('auth/reset_password', {
      ...pageMessages(ctx.i18n, 'auth'),
      token: ctx.params.token as string,
    })
  }

  async update(ctx: HttpContext) {
    if (!(await this.passwordReset.isAvailable())) {
      return this.notFound(ctx)
    }

    const { token, password } = await ctx.request.validateUsing(resetPasswordValidator)

    try {
      await this.passwordReset.resetPassword(token, password)
    } catch (error) {
      if (error instanceof InvalidAuthTokenException) {
        ctx.session.flash('error', ctx.i18n.t('auth.resetPassword.invalidLink'))
        return ctx.response.redirect().withQs(false).toRoute('password_reset.forgot')
      }
      throw error
    }

    ctx.session.flash('success', ctx.i18n.t('auth.resetPassword.success'))
    return ctx.response.redirect().withQs(false).toRoute('session.create')
  }
}
