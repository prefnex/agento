import { I18n } from '@adonisjs/i18n'
import i18nManager from '@adonisjs/i18n/services/main'
import type { HttpContext } from '@adonisjs/core/http'
import type { NextFn } from '@adonisjs/core/types/http'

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
    await ctx.auth.check()

    const locale = ctx.auth.user?.locale
    if (locale && i18nManager.supportedLocales().includes(locale)) {
      ctx.i18n = i18nManager.locale(locale)
      ctx.containerResolver.bindValue(I18n, ctx.i18n)
      if ('view' in ctx) {
        ctx.view.share({ i18n: ctx.i18n })
      }
    }

    return next()
  }
}
