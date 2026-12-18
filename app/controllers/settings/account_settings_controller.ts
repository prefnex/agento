import { inject } from '@adonisjs/core'
import type { HttpContext } from '@adonisjs/core/http'
import i18nManager from '@adonisjs/i18n/services/main'
import AccountPolicy from '#policies/account_policy'
import AccountService from '#services/account/account_service'
import AccountLifecycleService from '#services/account/account_lifecycle_service'
import PasswordResetService from '#services/account/password_reset_service'
import ReauthService from '#services/account/reauth_service'
import PasskeyService from '#services/account/passkey_service'
import LifecycleSettingsService from '#services/settings/lifecycle_settings_service'
import { messagesForLocale } from '#services/i18n/page_messages'
import AccountSettingsTransformer, {
  type AccountSettingsResource,
} from '#transformers/settings/account_settings_transformer'
import { updateProfileValidator } from '#validators/user'

function supportedTimezones(): string[] {
  const values = new Set<string>(Intl.supportedValuesOf('timeZone'))
  values.add('UTC')
  return [...values]
}

@inject()
export default class AccountSettingsController {
  constructor(
    private accountService: AccountService,
    private passwordReset: PasswordResetService,
    private reauth: ReauthService,
    private passkeys: PasskeyService,
    private lifecycle: AccountLifecycleService,
    private lifecycleSettings: LifecycleSettingsService
  ) {}

  async show({ auth, bouncer, inertia, i18n, session }: HttpContext) {
    await bouncer.with(AccountPolicy).authorize('manageOwnAccount')

    const user = auth.getUserOrFail()
    // ACC-13: an expired timed pause reads as resumed when actor state
    // loads; persist it here instead of waiting for the sweep.
    const freshUser = (await this.lifecycle.loadUserWithExpiredPauseResolved(user.id)) ?? user
    const passkeyRows = await this.passkeys.listForUser(user.id)

    const data = new AccountSettingsTransformer({
      timezones: supportedTimezones(),
      reauthFresh: this.reauth.isFresh(session.get('reauthenticatedAt')),
      mailConfigured: await this.passwordReset.isAvailable(),
      hasPasskeys: passkeyRows.length > 0,
      // The Lucid column is typed `string`; the DB CHECK constrains it to UserStatus.
      status: freshUser.status as AccountSettingsResource['status'],
      pausedUntil: freshUser.pausedUntil?.toISO() ?? null,
      closureGraceDays: await this.lifecycleSettings.getClosureGraceDays(),
    }).toObject()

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
      ...data,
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
