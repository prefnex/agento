import { inject } from '@adonisjs/core'
import type { HttpContext } from '@adonisjs/core/http'
import AccountPolicy from '#policies/account_policy'
import AccountLifecycleService from '#services/account/account_lifecycle_service'

@inject()
export default class AccountLifecycleController {
  constructor(private lifecycle: AccountLifecycleService) {}

  async reopen({ auth, bouncer, response }: HttpContext) {
    await bouncer.with(AccountPolicy).authorize('manageOwnAccount')
    await this.lifecycle.reopenAccount({ userId: auth.getUserOrFail().id, via: 'app' })
    return response.noContent()
  }
}
