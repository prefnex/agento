import type { HttpContext } from '@adonisjs/core/http'
import { pageMessages } from '#services/i18n/page_messages'

export default class AdminController {
  async index({ inertia, i18n }: HttpContext) {
    // Placeholder landing for the instance-admin area until the admin UI
    // ships; access is already restricted to active instance admins by
    // RequireAdminMiddleware (IAM-10, IAM-11).
    return inertia.render('dashboard', {
      ...pageMessages(i18n, 'dashboard'),
    })
  }
}
