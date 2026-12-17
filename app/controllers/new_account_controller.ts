import User from '#models/user'
import { signupValidator } from '#validators/user'
import type { HttpContext } from '@adonisjs/core/http'
import { pageMessages } from '#services/i18n/page_messages'

export default class NewAccountController {
  async create({ inertia, i18n }: HttpContext) {
    return inertia.render('auth/signup', {
      ...pageMessages(i18n, 'auth'),
    })
  }

  async store({ request, response, auth }: HttpContext) {
    const { fullName, email, password } = await request.validateUsing(signupValidator)
    const user = await User.create({ fullName, email, password })

    await auth.use('web').login(user)
    response.redirect().toRoute('dashboard')
  }
}
