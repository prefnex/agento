import type { HttpContext } from '@adonisjs/core/http'

/**
 * Chats is now the home workspace (owner decision, 2026-12-21).
 * Redirecting `/dashboard` preserves every existing link, login redirect,
 * email CTA, and toast target without breaking routes.
 */
export default class DashboardController {
  async index({ response }: HttpContext) {
    return response.redirect().toRoute('chats.index')
  }
}
