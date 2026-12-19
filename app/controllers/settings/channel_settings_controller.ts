import { inject } from '@adonisjs/core'
import type { HttpContext } from '@adonisjs/core/http'
import i18nManager from '@adonisjs/i18n/services/main'
import AccountPolicy from '#policies/account_policy'
import ChannelLinkService from '#services/channels/channel_link_service'

/**
 * Settings → Account Telegram linking (OVR-15): generating a link code
 * flashes the plaintext once into the settings data for that one page
 * render (hash-only storage, IAM-06); unlinking deletes the caller's own
 * identity. Thin controller: authorize, delegate, redirect back.
 */
@inject()
export default class ChannelSettingsController {
  constructor(private channelLinks: ChannelLinkService) {}

  async store({ auth, bouncer, response, session }: HttpContext) {
    await bouncer.with(AccountPolicy).authorize('manageOwnAccount')

    const user = auth.getUserOrFail()
    const actor = { userId: user.id, via: 'dashboard' as const }
    const { code, expiresAt } = await this.channelLinks.createLinkCode(actor)

    session.flash('telegramLinkCode', { code, expiresAt: expiresAt.toISO() })

    return response.redirect().back()
  }

  async destroy({ auth, bouncer, i18n, params, response, session }: HttpContext) {
    await bouncer.with(AccountPolicy).authorize('manageOwnAccount')

    const user = auth.getUserOrFail()
    const actor = { userId: user.id, via: 'dashboard' as const }
    await this.channelLinks.unlinkChannelIdentity(actor, params.id)

    session.flash(
      'success',
      i18nManager.locale(i18n.locale).t('settings.account.telegram.unlinked')
    )

    return response.redirect().back()
  }
}
