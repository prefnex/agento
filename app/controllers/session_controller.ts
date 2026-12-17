import { inject } from '@adonisjs/core'
import { loginValidator } from '#validators/user'
import type { HttpContext } from '@adonisjs/core/http'
import AccountService from '#services/account/account_service'
import { pageMessages } from '#services/i18n/page_messages'

@inject()
export default class SessionController {
  constructor(private accountService: AccountService) {}

  async create({ inertia, i18n }: HttpContext) {
    return inertia.render('auth/login', {
      ...pageMessages(i18n, 'auth'),
      registrationOpen: await this.accountService.isRegistrationAvailable(),
    })
  }

  async store({ request, auth, response }: HttpContext) {
    const { email, password } = await request.validateUsing(loginValidator)
    const user = await this.accountService.authenticate(email, password)

    await auth.use('web').login(user)
    response.redirect().toRoute('dashboard')
  }

  async destroy({ auth, response }: HttpContext) {
    await auth.use('web').logout()
    response.redirect().toRoute('session.create')
  }
}
