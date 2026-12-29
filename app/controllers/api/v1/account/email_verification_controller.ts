import { inject } from '@adonisjs/core'
import type { HttpContext } from '@adonisjs/core/http'
import AccountPolicy from '#policies/account_policy'
import EmailVerificationService from '#services/account/email_verification_service'

@inject()
export default class EmailVerificationController {
  constructor(private emailVerification: EmailVerificationService) {}

  async resend({ auth, bouncer, response }: HttpContext) {
    await bouncer.with(AccountPolicy).authorize('manageOwnAccount')
    await this.emailVerification.resend({ userId: auth.getUserOrFail().id, via: 'app' })
    return response.noContent()
  }
}
