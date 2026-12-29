import { inject } from '@adonisjs/core'
import type { HttpContext } from '@adonisjs/core/http'
import type { NextFn } from '@adonisjs/core/types/http'
import TwoFactorService from '#services/account/two_factor_service'
import SecuritySettingsService from '#services/settings/security_settings_service'

/**
 * ACC-08: accounts that must have 2FA — every user while the instance
 * setting is on, and instance admins while the admins mandate is on
 * (default) — are funnelled to the security settings until setup is
 * done. The security section itself,
 * re-auth, logout, and terms acceptance (which the security pages
 * require first) stay reachable; everything else is walled off.
 * So does resending the verification link: the email is verified before
 * 2FA setup opens (ACC-14).
 */
@inject()
export default class RequireMandatoryTwoFactorMiddleware {
  constructor(
    private twoFactor: TwoFactorService,
    private securitySettings: SecuritySettingsService
  ) {}

  async handle(ctx: HttpContext, next: NextFn) {
    const user = ctx.auth.user
    // Suspended accounts are never funnelled into a setup they cannot
    // complete (the security pages authorize and 403 them). Enforcing
    // account status on the pages that don't authorize yet (dashboard)
    // is a separate follow-up — see the K020 review R6.
    if (!user || user.status === 'suspended') {
      return next()
    }

    if (!(await this.securitySettings.isMandatoryForRole(user.role))) {
      return next()
    }

    if (await this.twoFactor.isEnabled(user.id)) {
      return next()
    }

    const path = ctx.request.url().split('?')[0]
    if (
      path.startsWith('/settings/security') ||
      path === '/settings/reauth' ||
      path === '/logout' ||
      path === '/verify-email/resend' ||
      path === '/account/closed' ||
      path === '/account/reopen' ||
      path === '/terms/accept'
    ) {
      return next()
    }

    ctx.session.flash('error', ctx.i18n.t('settings.security.twoFactorRequired'))
    return ctx.response.redirect().withQs(false).toRoute('settings.security.show')
  }
}
