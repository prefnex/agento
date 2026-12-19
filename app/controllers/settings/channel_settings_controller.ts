import { inject } from '@adonisjs/core'
import type { HttpContext } from '@adonisjs/core/http'
import i18nManager from '@adonisjs/i18n/services/main'
import AccountPolicy from '#policies/account_policy'
import ChannelLinkService from '#services/channels/channel_link_service'
import { pageMessages } from '#services/i18n/page_messages'

/**
 * Settings → Channels (K060, moved from Account): generating a link
 * code flashes the plaintext once into the settings data for that one
 * page render (hash-only storage, IAM-06); unlinking deletes the
 * caller's own identity. Section data rides the shared `settingsData`
 * prop (K033); this controller wires the deep link and the writes.
 * Thin controller: authorize, delegate, redirect back.
 */
@inject()
export default class ChannelSettingsController {
  constructor(private channelLinks: ChannelLinkService) {}

  async show({ bouncer, inertia, i18n }: HttpContext) {
    await bouncer.with(AccountPolicy).authorize('manageOwnAccount')

    return inertia.render('dashboard', {
      pageMessages: {
        ...pageMessages(i18n, 'dashboard').pageMessages,
        ...pageMessages(i18n, 'settings').pageMessages,
      },
      settingsSection: 'channels',
    })
  }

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
      i18nManager.locale(i18n.locale).t('settings.channels.telegram.unlinked')
    )

    return response.redirect().back()
  }
}
