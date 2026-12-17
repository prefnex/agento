import type { HttpContext } from '@adonisjs/core/http'
import { pageMessages } from '#services/i18n/page_messages'

export default class HomeController {
  async index({ inertia, i18n }: HttpContext) {
    return inertia.render('home', {
      ...pageMessages(i18n, 'home'),
    })
  }
}
