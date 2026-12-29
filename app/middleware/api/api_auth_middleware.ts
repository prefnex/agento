import { errors } from '@adonisjs/auth'
import { AccessToken } from '@adonisjs/auth/access_tokens'
import { inject } from '@adonisjs/core'
import type { HttpContext } from '@adonisjs/core/http'
import type { NextFn } from '@adonisjs/core/types/http'
import { applyAccountLocale } from '#middleware/silent_auth_middleware'
import DeviceService from '#services/account/device_service'

const TOKEN_PREFIX = 'oat_'
const UUID_PATTERN = /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i

/**
 * Signs the app in from `Authorization: Bearer` (IAM-17, T109 API-10).
 * The token is good only while its device is (API-11, API-12), and the
 * session cookie is never looked at (API-13).
 */
@inject()
export default class ApiAuthMiddleware {
  constructor(private devices: DeviceService) {}

  async handle(ctx: HttpContext, next: NextFn) {
    if (!this.isWellFormed(ctx.request.header('authorization'))) {
      throw this.unauthorized()
    }

    const user = await ctx.auth.authenticateUsing(['api'])
    const deviceId = user.currentAccessToken?.name
    if (!deviceId || !(await this.devices.verifyAndTouchSessionDevice(user.id, deviceId))) {
      throw this.unauthorized()
    }

    applyAccountLocale(ctx, user.locale)
    return next()
  }

  /** The token's id is a uuid column: PostgreSQL fails on any other text. */
  private isWellFormed(header: string | undefined): boolean {
    const [type, value] = (header ?? '').split(' ')
    if (type.toLowerCase() !== 'bearer' || !value) {
      return false
    }
    const token = AccessToken.decode(TOKEN_PREFIX, value)
    return token !== null && UUID_PATTERN.test(token.identifier)
  }

  private unauthorized() {
    return new errors.E_UNAUTHORIZED_ACCESS('Unauthorized access', {
      guardDriverName: 'access_tokens',
    })
  }
}
