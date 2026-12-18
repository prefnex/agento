import AdminPolicy from '#policies/admin_policy'
import type { HttpContext } from '@adonisjs/core/http'
import type { NextFn } from '@adonisjs/core/types/http'

/**
 * RequireAdminMiddleware denies access to instance-administration routes
 * unless the authenticated user may manage the instance (IAM-10, IAM-11).
 * A denial raises E_AUTHORIZATION_FAILURE with HTTP status 403.
 */
export default class RequireAdminMiddleware {
  async handle(ctx: HttpContext, next: NextFn) {
    await ctx.bouncer.with(AdminPolicy).authorize('manageInstance')
    return next()
  }
}
