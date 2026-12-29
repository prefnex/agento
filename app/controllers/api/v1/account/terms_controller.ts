import { inject } from '@adonisjs/core'
import type { HttpContext } from '@adonisjs/core/http'
import AccountPolicy from '#policies/account_policy'
import AccountService from '#services/account/account_service'

@inject()
export default class TermsController {
  constructor(private accounts: AccountService) {}

  async show({ auth, bouncer, i18n, serialize }: HttpContext) {
    await bouncer.with(AccountPolicy).authorize('manageOwnAccount')
    return serialize(await this.accounts.currentTerms(auth.getUserOrFail().id, i18n.locale))
  }

  async accept({ auth, bouncer, response }: HttpContext) {
    await bouncer.with(AccountPolicy).authorize('manageOwnAccount')
    await this.accounts.acceptCurrentTerms({ userId: auth.getUserOrFail().id, via: 'app' })
    return response.noContent()
  }
}
