import { inject } from '@adonisjs/core'
import { signupValidator } from '#validators/user'
import type { HttpContext } from '@adonisjs/core/http'
import AccountService from '#services/account/account_service'
import DeviceService from '#services/account/device_service'
import LegalSettingsService from '#services/settings/legal_settings_service'
import { pageMessages } from '#services/i18n/page_messages'

@inject()
export default class NewAccountController {
  constructor(
    private accountService: AccountService,
    private legalSettings: LegalSettingsService,
    private devices: DeviceService
  ) {}

  async create({ inertia, i18n, request, session, response }: HttpContext) {
    const rawToken = request.input('token')
    const token = typeof rawToken === 'string' && rawToken.trim() ? rawToken.trim() : null
    if (
      !(await this.accountService.isRegistrationAvailable({
        token,
        locale: i18n.locale === 'ar' ? 'ar' : 'en',
      }))
    ) {
      const message = i18n.t('auth.registration.closed')
      session.flash(
        'error',
        message === 'auth.registration.closed' ? 'Registration is currently closed.' : message
      )
      return response.redirect().toRoute('session.create')
    }

    const legal = await this.legalSettings.getSettings()

    return inertia.render('auth/signup', {
      token,
      ...pageMessages(i18n, 'auth'),
      legal: {
        minimumAge: legal.minimumAge,
        requireTerms: Boolean(legal.requireTerms && legal.termsVersion),
        termsUrl: legal.termsUrl,
        privacyUrl: legal.privacyUrl,
      },
    })
  }

  async store({ request, response, auth, i18n, session }: HttpContext) {
    const legal = await this.legalSettings.getSettings()
    const requireTerms = Boolean(legal.requireTerms && legal.termsVersion)

    const payload = await request.validateUsing(signupValidator, {
      meta: { requireTerms },
    })
    const result = await this.accountService.register({
      fullName: payload.fullName,
      email: payload.email,
      password: payload.password,
      locale: payload.locale ?? (i18n.locale === 'ar' ? 'ar' : 'en'),
      timezone: payload.timezone,
      ageConfirmed: true,
      termsAccepted: Boolean(payload.termsAccepted),
      token: payload.token ?? null,
      via: 'dashboard',
    })

    if (result.status === 'pending_verification') {
      session.flash('success', i18n.t('auth.verifyEmail.resent'))
      return response.redirect().withQs(false).toRoute('email_verification.notice')
    }

    // ACC-14/AC4: with mail configured, a new signup lands on /verify-email in
    // the exact same unauthenticated state as a duplicate-email signup; the
    // user signs in afterwards to reach /dashboard and resend. Only log in
    // (and go to /dashboard) when no verification is required.
    if (result.requiresEmailVerification) {
      session.flash('success', i18n.t('auth.verifyEmail.resent'))
      return response.redirect().withQs(false).toRoute('email_verification.notice')
    }

    const deviceId = await this.devices.registerSignIn(result.user.id, {
      userAgent: request.header('user-agent') ?? null,
      ip: request.ip() ?? null,
    })

    await auth.use('web').login(result.user)
    session.put('deviceId', deviceId)
    // IAM-14: a fresh sign-up opens the 15-minute re-authentication window.
    session.put('reauthenticatedAt', Date.now())

    return response.redirect().withQs(false).toRoute('dashboard')
  }
}
