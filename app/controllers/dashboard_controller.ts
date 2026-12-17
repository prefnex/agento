import type { HttpContext } from '@adonisjs/core/http'
import { pageMessages } from '#services/i18n/page_messages'

export default class DashboardController {
  async index({ inertia, i18n }: HttpContext) {
    return inertia.render('dashboard', {
      ...pageMessages(i18n, 'dashboard'),
    })
  }
}
