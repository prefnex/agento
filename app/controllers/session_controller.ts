import { inject } from '@adonisjs/core'
import { loginValidator } from '#validators/user'
import type { HttpContext } from '@adonisjs/core/http'
import AccountService from '#services/account/account_service'
import DeviceService from '#services/account/device_service'
import PasswordResetService from '#services/account/password_reset_service'
import TwoFactorService from '#services/account/two_factor_service'
import { redirectAfterSignIn } from '#middleware/remember_return_middleware'
import { pageMessages } from '#services/i18n/page_messages'

@inject()
export default class SessionController {
  constructor(
    private accountService: AccountService,
    private passwordReset: PasswordResetService,
    private twoFactor: TwoFactorService,
    private devices: DeviceService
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

  async store(ctx: HttpContext) {
    const { request, auth, response, session } = ctx
    const { email, password } = await request.validateUsing(loginValidator)
    const user = await this.accountService.authenticate(email, password)

    // IAM-08: a user with 2FA enabled does not get a session on the
    // password alone — a 5-minute pending-2FA window opens instead, and
    // only the challenge route (and logout) is reachable inside it.
    if (await this.twoFactor.isEnabled(user.id)) {
      session.regenerate()
      session.put('pending2faUserId', user.id)
      session.put('pending2faExpiresAt', Date.now() + 5 * 60_000)
      return response.redirect().withQs(false).toRoute('two_factor.challenge')
    }

    const deviceId = await this.devices.registerSignIn(user.id, {
      userAgent: request.header('user-agent') ?? null,
      ip: request.ip() ?? null,
    })

    await auth.use('web').login(user)
    session.put('deviceId', deviceId)
    // IAM-14: a fresh sign-in opens the 15-minute re-authentication window.
    session.put('reauthenticatedAt', Date.now())
    return redirectAfterSignIn(ctx)
  }

  async destroy({ auth, response, session }: HttpContext) {
    const user = auth.user
    const deviceId = session.get('deviceId')
    if (user) {
      await this.devices.revokeCurrentOnLogout(
        user.id,
        typeof deviceId === 'string' ? deviceId : null
      )
    }
    await auth.use('web').logout()
    response.redirect().toRoute('session.create')
  }
}
