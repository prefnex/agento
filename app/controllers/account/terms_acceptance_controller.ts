import { inject } from '@adonisjs/core'
import type { HttpContext } from '@adonisjs/core/http'
import AccountService from '#services/account/account_service'
import { pageMessages } from '#services/i18n/page_messages'

@inject()
export default class TermsAcceptanceController {
  constructor(private accountService: AccountService) {}

  async show({ auth, inertia, i18n, response }: HttpContext) {
    const user = auth.getUserOrFail()
    const { required, legal } = await this.accountService.needsTermsReacceptance(user.id)

    if (!required) {
      return response.redirect().toRoute('dashboard')
    }

    const changeSummary =
      i18n.locale === 'ar'
        ? (legal.changeSummary?.ar ?? legal.changeSummary?.en ?? null)
        : (legal.changeSummary?.en ?? legal.changeSummary?.ar ?? null)

    return inertia.render('auth/accept_terms', {
      ...pageMessages(i18n, 'auth'),
      legal: {
        termsVersion: legal.termsVersion,
        termsUrl: legal.termsUrl,
        privacyUrl: legal.privacyUrl,
        changeSummary,
      },
    })
  }

  async store({ auth, response }: HttpContext) {
    const user = auth.getUserOrFail()
    await this.accountService.acceptCurrentTerms({ userId: user.id, via: 'dashboard' })
    return response.redirect().toRoute('dashboard')
  }
}
