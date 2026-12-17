import { inject } from '@adonisjs/core'
import type { HttpContext } from '@adonisjs/core/http'
import AccountService from '#services/account/account_service'
import { pageMessages } from '#services/i18n/page_messages'

@inject()
export default class HomeController {
  constructor(private accountService: AccountService) {}

  async index({ inertia, i18n }: HttpContext) {
    return inertia.render('home', {
      ...pageMessages(i18n, 'home'),
      registrationOpen: await this.accountService.isRegistrationAvailable(),
    })
  }
}
