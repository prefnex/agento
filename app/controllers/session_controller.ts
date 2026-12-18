import { inject } from '@adonisjs/core'
import { loginValidator } from '#validators/user'
import type { HttpContext } from '@adonisjs/core/http'
import AccountService from '#services/account/account_service'
import PasswordResetService from '#services/account/password_reset_service'
import { pageMessages } from '#services/i18n/page_messages'

@inject()
export default class SessionController {
  constructor(
    private accountService: AccountService,
    private passwordReset: PasswordResetService
  ) {}

  async create({ inertia, i18n }: HttpContext) {
    return inertia.render('auth/login', {
      ...pageMessages(i18n, 'auth'),
      registrationOpen: await this.accountService.isRegistrationAvailable(),
      // IAM-06: the "Forgot password?" link is shown only when mail (and
      // therefore password reset) is configured.
      mailConfigured: await this.passwordReset.isAvailable(),
    })
  }

  async store({ request, auth, response, session }: HttpContext) {
    const { email, password } = await request.validateUsing(loginValidator)
    const user = await this.accountService.authenticate(email, password)

    await auth.use('web').login(user)
    // IAM-14: a fresh sign-in opens the 15-minute re-authentication window.
    session.put('reauthenticatedAt', Date.now())
    response.redirect().toRoute('dashboard')
  }

  async destroy({ auth, response }: HttpContext) {
    await auth.use('web').logout()
    response.redirect().toRoute('session.create')
  }
}
