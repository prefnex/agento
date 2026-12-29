import type { HttpContext } from '@adonisjs/core/http'
import type { NextFn } from '@adonisjs/core/types/http'
import SessionMiddleware from '@adonisjs/session/session_middleware'
import ShieldMiddleware from '@adonisjs/shield/shield_middleware'
import { isApiRequest } from '#config/api'

/**
 * Opens the session and checks the CSRF token, for site requests only.
 * The app's API signs in with a token and never reads or writes a
 * cookie (T109 API-13). Shield's `exceptRoutes` is not enough for that:
 * it still saves a CSRF secret in the session of an excepted route, so
 * every API request would open a session.
 */
export default class SiteSessionMiddleware {
  async handle(ctx: HttpContext, next: NextFn) {
    if (isApiRequest(ctx)) {
      ctx.response.header('X-Content-Type-Options', 'nosniff')
      return next()
    }

    const session = await ctx.containerResolver.make(SessionMiddleware)
    const shield = await ctx.containerResolver.make(ShieldMiddleware)
    return session.handle(ctx, () => shield.handle(ctx, next))
  }
}
