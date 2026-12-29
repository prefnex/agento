import type { HttpContext } from '@adonisjs/core/http'
import type { NextFn } from '@adonisjs/core/types/http'
import { isApiRequest } from '#config/api'

const ALLOWED_PATHS = [
  '/login/2fa',
  '/logout',
  // ACC-09: a Passkey sign-in may finish a pending-2FA session.
  '/login/passkey/options',
  '/login/passkey/verify',
]

/**
 * IAM-08: a password sign-in for a user with 2FA enabled does not open a
 * session — it opens a 5-minute pending-2FA window. While that window is
 * open, every route except the challenge itself and logout is walled off;
 * an expired window is cleared and the request proceeds as a guest.
 */
export default class RequireTwoFactorChallengeMiddleware {
  async handle(ctx: HttpContext, next: NextFn) {
    // The pending window lives in the site's session (T109 API-13).
    if (isApiRequest(ctx)) {
      return next()
    }

    const pendingUserId = ctx.session.get('pending2faUserId')
    if (typeof pendingUserId !== 'string' || pendingUserId.length === 0) {
      return next()
    }

    const expiresAt = ctx.session.get('pending2faExpiresAt')
    if (typeof expiresAt !== 'number' || expiresAt <= Date.now()) {
      ctx.session.forget('pending2faUserId')
      ctx.session.forget('pending2faExpiresAt')
      return next()
    }

    const path = ctx.request.url().split('?')[0]
    if (ALLOWED_PATHS.includes(path)) {
      return next()
    }

    return ctx.response.redirect().withQs(false).toRoute('two_factor.challenge')
  }
}
