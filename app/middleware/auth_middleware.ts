import { inject } from '@adonisjs/core'
import type { HttpContext } from '@adonisjs/core/http'
import type { NextFn } from '@adonisjs/core/types/http'
import type { Authenticators } from '@adonisjs/auth/types'
import DeviceService from '#services/account/device_service'

/**
 * Auth middleware is used authenticate HTTP requests and deny
 * access to unauthenticated users.
 *
 * IAM-16: an authenticated session must carry a live device id; a
 * revoked or missing device signs the session out and redirects to
 * the login page (the device was revoked elsewhere or the session
 * predates device tracking).
 */
@inject()
export default class AuthMiddleware {
  /**
   * The URL to redirect to, when authentication fails
   */
  redirectTo = '/login'

  constructor(private devices: DeviceService) {}

  async handle(
    ctx: HttpContext,
    next: NextFn,
    options: {
      guards?: (keyof Authenticators)[]
    } = {}
  ) {
    await ctx.auth.authenticateUsing(options.guards, { loginRoute: this.redirectTo })

    const user = ctx.auth.user
    if (user) {
      const deviceId = ctx.session.get('deviceId')
      const valid =
        typeof deviceId === 'string' &&
        (await this.devices.verifyAndTouchSessionDevice(user.id, deviceId))
      if (!valid) {
        await ctx.auth.use('web').logout()
        ctx.session.clear()
        return ctx.response.redirect().withQs(false).toRoute('session.create')
      }
    }

    return next()
  }
}
