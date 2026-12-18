import { inject } from '@adonisjs/core'
import type { HttpContext } from '@adonisjs/core/http'
import AccountPolicy from '#policies/account_policy'
import PersonalizationService from '#services/personalization/personalization_service'
import { pageMessages } from '#services/i18n/page_messages'
import AssistantProfileTransformer, {
  type AssistantPresetOptionResource,
} from '#transformers/personalization/assistant_profile_transformer'
import { updateAssistantProfileValidator } from '#validators/personalization/assistant_validators'

function labelOf(value: unknown): { ar: string; en: string } {
  const label = (value ?? {}) as { ar?: unknown; en?: unknown }
  return {
    ar: typeof label.ar === 'string' ? label.ar : '',
    en: typeof label.en === 'string' ? label.en : '',
  }
}

@inject()
export default class AssistantSettingsController {
  constructor(private personalization: PersonalizationService) {}

  async show({ auth, bouncer, inertia, i18n }: HttpContext) {
    await bouncer.with(AccountPolicy).authorize('manageOwnAccount')

    const user = auth.getUserOrFail()
    const profile = await this.personalization.getOrProvisionProfile(user.id)
    const defaults = await this.personalization.getDefaults()
    const [personalityPresets, stylePresets] = await Promise.all([
      this.personalization.listEnabledPresets('personality'),
      this.personalization.listEnabledPresets('style'),
    ])

    const toOption = (preset: { id: string; label: unknown }): AssistantPresetOptionResource => ({
      id: preset.id,
      label: labelOf(preset.label),
    })

    const data = new AssistantProfileTransformer({
      assistantName: profile.assistantName,
      personalityPresetId: profile.personalityPresetId,
      stylePresetId: profile.stylePresetId,
      customDescription: profile.customDescription,
      avatarPreset: profile.avatarPreset,
      personalityPresets: personalityPresets.map(toOption),
      stylePresets: stylePresets.map(toOption),
      allowCustomDescription: defaults.allowCustomDescription,
      maxCustomDescriptionLength: defaults.maxCustomDescriptionLength,
      locale: i18n.locale === 'ar' ? 'ar' : 'en',
    }).toObject()

    return inertia.render('dashboard', {
      pageMessages: {
        ...pageMessages(i18n, 'dashboard').pageMessages,
        ...pageMessages(i18n, 'settings').pageMessages,
      },
      ...data,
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
