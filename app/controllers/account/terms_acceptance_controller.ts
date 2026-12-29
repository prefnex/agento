import { inject } from '@adonisjs/core'
import type { HttpContext } from '@adonisjs/core/http'
import AccountService from '#services/account/account_service'
import { pageMessages } from '#services/i18n/page_messages'

@inject()
export default class TermsAcceptanceController {
  constructor(private accountService: AccountService) {}

  async show({ auth, inertia, i18n, response }: HttpContext) {
    const user = auth.getUserOrFail()
    const { required, ...legal } = await this.accountService.currentTerms(user.id, i18n.locale)

    if (!required) {
      return response.redirect().toRoute('dashboard')
    }

    return inertia.render('auth/accept_terms', {
      ...pageMessages(i18n, 'auth'),
      legal,
    })
  }

  async store({ auth, response }: HttpContext) {
    const user = auth.getUserOrFail()
    await this.accountService.acceptCurrentTerms({ userId: user.id, via: 'dashboard' })
    return response.redirect().toRoute('dashboard')
  }
}
