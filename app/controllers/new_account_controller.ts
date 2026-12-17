import { inject } from '@adonisjs/core'
import { signupValidator } from '#validators/user'
import type { HttpContext } from '@adonisjs/core/http'
import AccountService from '#services/account/account_service'
import LegalSettingsService from '#services/settings/legal_settings_service'
import { pageMessages } from '#services/i18n/page_messages'

@inject()
export default class NewAccountController {
  constructor(
    private accountService: AccountService,
    private legalSettings: LegalSettingsService
  ) {}

  async create({ inertia, i18n, session, response }: HttpContext) {
    if (!(await this.accountService.isRegistrationAvailable())) {
      const message = i18n.t('auth.registration.closed')
      session.flash(
        'error',
        message === 'auth.registration.closed' ? 'Registration is currently closed.' : message
      )
      return response.redirect().toRoute('session.create')
    }

    const legal = await this.legalSettings.getSettings()

    return inertia.render('auth/signup', {
      ...pageMessages(i18n, 'auth'),
      legal: {
        minimumAge: legal.minimumAge,
        requireTerms: Boolean(legal.requireTerms && legal.termsVersion),
        termsUrl: legal.termsUrl,
        privacyUrl: legal.privacyUrl,
      },
    })
  }

  async store({ request, response, auth, i18n }: HttpContext) {
    const legal = await this.legalSettings.getSettings()
    const requireTerms = Boolean(legal.requireTerms && legal.termsVersion)

    const payload = await request.validateUsing(signupValidator, {
      meta: { requireTerms },
    })
    const user = await this.accountService.register({
      fullName: payload.fullName,
      email: payload.email,
      password: payload.password,
      locale: payload.locale ?? (i18n.locale === 'ar' ? 'ar' : 'en'),
      timezone: payload.timezone,
      ageConfirmed: true,
      termsAccepted: Boolean(payload.termsAccepted),
    })

    await auth.use('web').login(user)
    response.redirect().toRoute('dashboard')
  }
}
