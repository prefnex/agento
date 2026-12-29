import { inject } from '@adonisjs/core'
import type { HttpContext } from '@adonisjs/core/http'
import type { NextFn } from '@adonisjs/core/types/http'
import EmailVerificationService from '#services/account/email_verification_service'

/**
 * ACC-14, IAM-15: until the email is verified, a signed-in user gets the
 * verify-email page instead of the dashboard. Resending the link, signing
 * out and the closed-account screen (ACC-12, guarded by
 * `requireActiveAccount`) stay reachable.
 */
@inject()
export default class RequireVerifiedEmailMiddleware {
  constructor(private emailVerification: EmailVerificationService) {}

  async handle(ctx: HttpContext, next: NextFn) {
    const user = ctx.auth.user
    if (!user || user.emailVerifiedAt) {
      return next()
    }

    const path = ctx.request.url().split('?')[0]
    if (
      path === '/verify-email/resend' ||
      path === '/logout' ||
      path === '/account/closed' ||
      path === '/account/reopen'
    ) {
      return next()
    }

    if (await this.emailVerification.isVerificationRequired()) {
      return ctx.response.redirect().withQs(false).toRoute('email_verification.notice')
    }

    return next()
  }
}
