import { Exception } from '@adonisjs/core/exceptions'
import type { HttpContext } from '@adonisjs/core/http'
import AdminPolicy from '#policies/admin_policy'
import { pageMessages } from '#services/i18n/page_messages'

/**
 * Settings → System status (K059, P025 SCL-02/04/09/10): the instance
 * admin's live prerequisite checks. Super-admin only — anyone else
 * gets a 404 (the section does not exist for them), mirroring the
 * gated-section posture. Read-only (SCL-11): check data rides the
 * shared `settingsData` prop; this controller only wires the deep
 * link. Fixes happen on the gated admin pages the checks link to.
 */
export default class SystemSettingsController {
  async show({ bouncer, inertia, i18n }: HttpContext) {
    const allowed = await bouncer.with(AdminPolicy).allows('manageInstance')
    if (!allowed) {
      throw new Exception('Not found.', { code: 'E_NOT_FOUND', status: 404 })
    }

    return inertia.render('dashboard', {
      pageMessages: {
        ...pageMessages(i18n, 'dashboard').pageMessages,
        ...pageMessages(i18n, 'settings').pageMessages,
      },
      settingsSection: 'system',
    })
  }
}
