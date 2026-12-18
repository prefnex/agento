import { inject } from '@adonisjs/core'
import type { HttpContext } from '@adonisjs/core/http'
import EmailVerificationService from '#services/account/email_verification_service'
import InvalidAuthTokenException from '#exceptions/account/invalid_auth_token_exception'
import { pageMessages } from '#services/i18n/page_messages'

@inject()
export default class EmailVerificationController {
  constructor(private emailVerification: EmailVerificationService) {}

  async notice({ auth, inertia, i18n, response }: HttpContext) {
    const user = auth.user
    if (
      user &&
      (user.emailVerifiedAt || !(await this.emailVerification.isVerificationRequired()))
    ) {
      return response.redirect().withQs(false).toRoute('dashboard')
    }

    return inertia.render('auth/verify_email', {
      ...pageMessages(i18n, 'auth'),
      isAuthenticated: Boolean(user),
    })
  }

  async resend({ auth, response, session, i18n }: HttpContext) {
    const user = auth.getUserOrFail()
    await this.emailVerification.resend({ userId: user.id, via: 'dashboard' })
    session.flash('success', i18n.t('auth.verifyEmail.resent'))
    return response.redirect().back()
  }

  async confirm({ request, params, response, session, i18n, auth }: HttpContext) {
    if (!request.hasValidSignature()) {
      session.flash('error', i18n.t('auth.verifyEmail.invalidLink'))
      return response.redirect().withQs(false).toRoute('email_verification.notice')
    }

    try {
      await this.emailVerification.verify(params.token as string)
    } catch (error) {
      if (error instanceof InvalidAuthTokenException) {
        session.flash('error', i18n.t('auth.verifyEmail.invalidLink'))
        return response.redirect().withQs(false).toRoute('email_verification.notice')
      }
      throw error
    }

    session.flash('success', i18n.t('auth.verifyEmail.verified'))
    if (auth.user) {
      return response.redirect().withQs(false).toRoute('dashboard')
    }
    return response.redirect().withQs(false).toRoute('session.create')
  }
}
