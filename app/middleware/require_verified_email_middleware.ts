import { inject } from '@adonisjs/core'
import type { HttpContext } from '@adonisjs/core/http'
import type { NextFn } from '@adonisjs/core/types/http'
import EmailVerificationService from '#services/account/email_verification_service'

@inject()
export default class RequireVerifiedEmailMiddleware {
  constructor(private emailVerification: EmailVerificationService) {}

  async handle(ctx: HttpContext, next: NextFn) {
    const user = ctx.auth.user
    if (user && (await this.emailVerification.isVerificationRequired()) && !user.emailVerifiedAt) {
      return ctx.response.redirect().withQs(false).toRoute('email_verification.notice')
    }

    return next()
  }
}
