import { inject } from '@adonisjs/core'
import type { HttpContext } from '@adonisjs/core/http'
import { appActor } from '#controllers/api/v1/app_actor'
import ThemeService from '#services/appearance/theme_service'
import PersonalizationService from '#services/personalization/personalization_service'
import SettingsDataService from '#services/settings/settings_data_service'
import { updateUserAppearanceValidator } from '#validators/appearance/theme_validators'
import { updateAssistantProfileValidator } from '#validators/personalization/assistant_validators'

/** How the assistant behaves, and how the app looks. */
@inject()
export default class PreferencesController {
  constructor(
    private settings: SettingsDataService,
    private personalization: PersonalizationService,
    private theme: ThemeService
  ) {}

  async showAssistant(ctx: HttpContext) {
    await appActor(ctx)
    return ctx.serialize(
      await this.settings.assistantData(ctx.auth.getUserOrFail(), ctx.i18n.locale)
    )
  }

  async updateAssistant(ctx: HttpContext) {
    const actor = await appActor(ctx)
    await this.personalization.updateProfile(
      actor,
      await ctx.request.validateUsing(updateAssistantProfileValidator)
    )
    return ctx.response.noContent()
  }

  async showAppearance(ctx: HttpContext) {
    await appActor(ctx)
    return ctx.serialize(await this.settings.appearanceData(ctx.auth.getUserOrFail()))
  }

  async updateAppearance(ctx: HttpContext) {
    const actor = await appActor(ctx)
    await this.theme.saveUserAppearance(
      actor,
      await ctx.request.validateUsing(updateUserAppearanceValidator)
    )
    return ctx.response.noContent()
  }
}
