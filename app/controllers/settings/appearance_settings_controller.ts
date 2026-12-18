import { inject } from '@adonisjs/core'
import type { HttpContext } from '@adonisjs/core/http'
import AccountPolicy from '#policies/account_policy'
import ThemeService from '#services/appearance/theme_service'
import { pageMessages } from '#services/i18n/page_messages'
import UserAppearanceTransformer from '#transformers/appearance/user_appearance_transformer'
import { updateUserAppearanceValidator } from '#validators/appearance/theme_validators'

@inject()
export default class AppearanceSettingsController {
  constructor(private themeService: ThemeService) {}

  async show({ auth, bouncer, inertia, i18n }: HttpContext) {
    await bouncer.with(AccountPolicy).authorize('manageOwnAccount')

    const user = auth.getUserOrFail()
    const state = await this.themeService.getUserAppearanceState(user.id)
    const data = new UserAppearanceTransformer({ state }).toObject()

    return inertia.render('dashboard', {
      pageMessages: {
        ...pageMessages(i18n, 'dashboard').pageMessages,
        ...pageMessages(i18n, 'settings').pageMessages,
      },
      ...data,
      settingsSection: 'appearance',
    })
  }

  async update({ auth, bouncer, request, response }: HttpContext) {
    await bouncer.with(AccountPolicy).authorize('manageOwnAccount')

    const user = auth.getUserOrFail()
    const payload = await request.validateUsing(updateUserAppearanceValidator)

    await this.themeService.saveUserAppearance({ userId: user.id, via: 'dashboard' }, payload)

    return response.redirect().back()
  }
}
