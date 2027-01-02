import { inject } from '@adonisjs/core'
import type { HttpContext } from '@adonisjs/core/http'
import type { NextFn } from '@adonisjs/core/types/http'
import AccountStateException, {
  type AccountStateCode,
} from '#exceptions/account/account_state_exception'
import EmailNotVerifiedException from '#exceptions/account/email_not_verified_exception'
import AccountService from '#services/account/account_service'
import EmailVerificationService from '#services/account/email_verification_service'
import TwoFactorService from '#services/account/two_factor_service'
import SecuritySettingsService from '#services/settings/security_settings_service'

export type BlockingAccountState = AccountStateCode | 'EMAIL_NOT_VERIFIED'

/**
 * The states in which the site sends a signed-in user to one page. The
 * API answers `403` with the state's code (T109 API-04), checked in the
 * site's order. A route that ends a state lists it in `allow`.
 */
@inject()
export default class ApiAccountStateMiddleware {
  constructor(
    private accounts: AccountService,
    private emailVerification: EmailVerificationService,
    private twoFactor: TwoFactorService,
    private securitySettings: SecuritySettingsService
  ) {}

  async handle(
    ctx: HttpContext,
    next: NextFn,
    { allow = [] }: { allow?: BlockingAccountState[] } = {}
  ) {
    const user = ctx.auth.getUserOrFail()

    if (!allow.includes('ACCOUNT_CLOSED') && user.status === 'closed') {
      throw new AccountStateException('ACCOUNT_CLOSED')
    }

    // K183: a suspended account gets no normal API access even if a
    // token somehow survives device revocation.
    if (!allow.includes('ACCOUNT_SUSPENDED') && user.status === 'suspended') {
      throw new AccountStateException('ACCOUNT_SUSPENDED')
    }

    if (
      !allow.includes('EMAIL_NOT_VERIFIED') &&
      !user.emailVerifiedAt &&
      (await this.emailVerification.isVerificationRequired())
    ) {
      throw new EmailNotVerifiedException()
    }

    if (
      !allow.includes('TWO_FACTOR_MANDATORY') &&
      (await this.securitySettings.isMandatoryForRole(user.role)) &&
      !(await this.twoFactor.isEnabled(user.id))
    ) {
      throw new AccountStateException('TWO_FACTOR_MANDATORY')
    }

    if (!allow.includes('TERMS_ACCEPTANCE_REQUIRED')) {
      const { required } = await this.accounts.needsTermsReacceptance(user.id)
      if (required) {
        throw new AccountStateException('TERMS_ACCEPTANCE_REQUIRED')
      }
    }

    return next()
  }
}
