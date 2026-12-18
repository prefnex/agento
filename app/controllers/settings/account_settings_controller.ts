import { inject } from '@adonisjs/core'
import type { HttpContext } from '@adonisjs/core/http'
import i18nManager from '@adonisjs/i18n/services/main'
import AccountPolicy from '#policies/account_policy'
import AccountService from '#services/account/account_service'
import { pageMessages } from '#services/i18n/page_messages'
import AccountSettingsTransformer from '#transformers/settings/account_settings_transformer'
import { updateProfileValidator } from '#validators/user'

function supportedTimezones(): string[] {
  const values = new Set<string>(Intl.supportedValuesOf('timeZone'))
  values.add('UTC')
  return [...values]
}

@inject()
export default class AccountSettingsController {
  constructor(private accountService: AccountService) {}

  async show({ bouncer, inertia, i18n }: HttpContext) {
    await bouncer.with(AccountPolicy).authorize('manageOwnAccount')

    const data = new AccountSettingsTransformer({ timezones: supportedTimezones() }).toObject()

    return inertia.render('settings/account', {
      ...pageMessages(i18n, 'settings'),
      ...data,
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
