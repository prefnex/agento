import { inject } from '@adonisjs/core'
import type { HttpContext } from '@adonisjs/core/http'
import AccountPolicy from '#policies/account_policy'
import PersonalizationService from '#services/personalization/personalization_service'
import { pageMessages } from '#services/i18n/page_messages'
import { updateAssistantProfileValidator } from '#validators/personalization/assistant_validators'

@inject()
export default class AssistantSettingsController {
  constructor(private personalization: PersonalizationService) {}

  async show({ bouncer, inertia, i18n }: HttpContext) {
    await bouncer.with(AccountPolicy).authorize('manageOwnAccount')

    // K033: section data comes from the shared `settingsData` prop; this
    // render only carries the section for the overlay's server-prop sync.
    return inertia.render('dashboard', {
      pageMessages: {
        ...pageMessages(i18n, 'dashboard').pageMessages,
        ...pageMessages(i18n, 'settings').pageMessages,
      },
      settingsSection: 'assistant',
    })
  }

  async update({ auth, bouncer, request, response, session, i18n }: HttpContext) {
    await bouncer.with(AccountPolicy).authorize('manageOwnAccount')

    const user = auth.getUserOrFail()
    const payload = await request.validateUsing(updateAssistantProfileValidator)

    await this.personalization.updateProfile({ userId: user.id, via: 'dashboard' }, payload)

    session.flash('success', i18n.t('settings.saved'))
    return response.redirect().back()
  }
}
