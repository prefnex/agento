import { inject } from '@adonisjs/core'
import type { HttpContext } from '@adonisjs/core/http'
import i18nManager from '@adonisjs/i18n/services/main'
import AccountPolicy from '#policies/account_policy'
import AccountService from '#services/account/account_service'
import { messagesForLocale } from '#services/i18n/page_messages'
import { updateProfileValidator } from '#validators/user'

@inject()
export default class AccountSettingsController {
  constructor(private accountService: AccountService) {}

  async show({ bouncer, inertia, i18n }: HttpContext) {
    await bouncer.with(AccountPolicy).authorize('manageOwnAccount')

    // K033: section data comes from the shared `settingsData` prop; this
    // render only carries the section for the overlay's server-prop sync.

    // The re-auth dialog (auth.reauth.*) renders on this page too.
    const messages = {
      pageMessages: {
        ...messagesForLocale(i18n.locale, 'dashboard'),
        ...messagesForLocale(i18n.locale, 'settings'),
        ...messagesForLocale(i18n.locale, 'auth'),
      },
    }

    return inertia.render('dashboard', {
      ...messages,
      settingsSection: 'account',
    })
  }

  async update({ auth, bouncer, request, response, session }: HttpContext) {
    await bouncer.with(AccountPolicy).authorize('manageOwnAccount')

    const user = auth.getUserOrFail()
    const payload = await request.validateUsing(updateProfileValidator)

    await this.accountService.updateProfile({ userId: user.id, via: 'dashboard' }, payload)

    const flashLocale =
      payload.locale ?? (i18nManager.supportedLocales().includes(user.locale) ? user.locale : 'en')
    session.flash('success', i18nManager.locale(flashLocale).t('settings.saved'))

    return response.redirect().back()
  }
}
