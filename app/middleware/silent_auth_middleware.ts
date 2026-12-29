import { I18n } from '@adonisjs/i18n'
import i18nManager from '@adonisjs/i18n/services/main'
import type { HttpContext } from '@adonisjs/core/http'
import type { NextFn } from '@adonisjs/core/types/http'
import { isApiRequest } from '#config/api'

/** Answers in the account's language when it is a supported one (LNG-10). */
export function applyAccountLocale(ctx: HttpContext, locale: string | null | undefined): void {
  if (locale && i18nManager.supportedLocales().includes(locale)) {
    ctx.i18n = i18nManager.locale(locale)
    ctx.containerResolver.bindValue(I18n, ctx.i18n)
    if ('view' in ctx) {
      ctx.view.share({ i18n: ctx.i18n })
    }
  }
}

/**
 * Silent auth middleware can be used as a global middleware to silent check
 * if the user is logged-in or not.
 *
 * The request continues as usual, even when the user is not logged-in.
 *
 * `DetectUserLocaleMiddleware` runs in `server.use` before the session and
 * auth middleware, so the account language (`users.locale`, LNG-10/OVR-05)
 * has the top priority only once auth has been checked here: a supported
 * `user.locale` overrides the cookie/`Accept-Language` detection.
 */
export default class SilentAuthMiddleware {
  async handle(ctx: HttpContext, next: NextFn) {
    // The API has no session to check: `ApiAuthMiddleware` signs it in.
    if (isApiRequest(ctx)) {
      return next()
    }

    await ctx.auth.check()
    applyAccountLocale(ctx, ctx.auth.user?.locale)

    return next()
  }
}
