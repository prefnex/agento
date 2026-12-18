import { inject } from '@adonisjs/core'
import type { HttpContext } from '@adonisjs/core/http'
import type { NextFn } from '@adonisjs/core/types/http'
import AccountService from '#services/account/account_service'

@inject()
export default class RequireTermsAcceptanceMiddleware {
  constructor(private accountService: AccountService) {}

  async handle(ctx: HttpContext, next: NextFn) {
    if (ctx.auth.user) {
      const { required } = await this.accountService.needsTermsReacceptance(ctx.auth.user.id)
      if (required) {
        return ctx.response.redirect().toRoute('terms.accept.show')
      }
    }

    return next()
  }
}
