import type { HttpContext } from '@adonisjs/core/http'
import type { NextFn } from '@adonisjs/core/types/http'

const SESSION_KEY = 'returnAfterSignIn'
const TTL_MS = 15 * 60_000
/** The session may be a cookie, so a long address is not kept. */
const MAX_LENGTH = 1024

/**
 * For pages the app opens in the browser (T109 API-20, API-21): a visitor
 * who has to sign in, accept the terms or verify first comes back to them.
 * What is kept is the path of the route itself, never an address from the
 * request's input, so it cannot lead to another site.
 */
export default class RememberReturnMiddleware {
  async handle(ctx: HttpContext, next: NextFn) {
    const path = ctx.request.url(true)
    if (path.length <= MAX_LENGTH) {
      ctx.session.put(SESSION_KEY, { path, expiresAt: Date.now() + TTL_MS })
    }
    return next()
  }
}

/** The page itself calls this once the visitor has reached it. */
export function forgetReturn(ctx: HttpContext): void {
  ctx.session.forget(SESSION_KEY)
}

/** Where to go after signing in; `null` means the dashboard. */
export function returnPath(ctx: HttpContext): string | null {
  const kept = ctx.session.get(SESSION_KEY)
  return kept && kept.expiresAt > Date.now() ? kept.path : null
}

/**
 * Ends a sign-in step. The page to return to may leave the site, which an
 * Inertia visit can't follow, so the browser loads it itself.
 */
export function redirectAfterSignIn(ctx: HttpContext) {
  const path = returnPath(ctx)
  if (!path) {
    return ctx.response.redirect().withQs(false).toRoute('dashboard')
  }
  return ctx.request.header('x-inertia')
    ? ctx.inertia.location(path)
    : ctx.response.redirect().withQs(false).toPath(path)
}
