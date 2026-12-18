import { inject } from '@adonisjs/core'
import type { HttpContext } from '@adonisjs/core/http'
import type { NextFn } from '@adonisjs/core/types/http'

/**
 * ACC-12: a signed-in user whose account is closed (signing in during
 * the grace period) is funnelled to the closed-account screen, where
 * they can reopen with one click or sign out. Only `/account/closed`,
 * `/account/reopen`, and `/logout` stay reachable, so no dashboard
 * work runs while closed. Paused users pass through normally so they
 * can view data or resume the assistant (ACC-13).
 *
 * Runs after the auth middleware (including its device check, IAM-16),
 * so a session whose device was revoked by the closure itself is
 * signed out by the auth middleware before this funnel ever sees it.
 */
@inject()
export default class RequireActiveAccountMiddleware {
  async handle(ctx: HttpContext, next: NextFn) {
    const user = ctx.auth.user
    if (!user || user.status !== 'closed') {
      return next()
    }

    const path = ctx.request.url().split('?')[0]
    if (path === '/account/closed' || path === '/account/reopen' || path === '/logout') {
      return next()
    }

    return ctx.response.redirect().withQs(false).toRoute('account.closed.show')
  }
}
