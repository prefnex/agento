import { inject } from '@adonisjs/core'
import type { HttpContext } from '@adonisjs/core/http'
import AdminExtensions from '#contracts/extensions/admin_extensions'
import ThemeService from '#services/appearance/theme_service'
import MailSettingsService from '#services/settings/mail_settings_service'
import { pageMessages } from '#services/i18n/page_messages'
import AdminAppearanceTransformer from '#transformers/appearance/admin_appearance_transformer'
import { adminThemeValidator } from '#validators/appearance/theme_validators'

@inject()
export default class AppearanceController {
  constructor(
    private themeService: ThemeService,
    private mailSettings: MailSettingsService,
    private adminExtensions: AdminExtensions
  ) {}

  async show(ctx: HttpContext) {
    const actor = { userId: ctx.auth.getUserOrFail().id, via: 'admin' as const }
    const theme = await this.themeService.getInstanceTheme()
    const mail = await this.mailSettings.readPublic()
    const pages = await this.adminExtensions.pages(actor)
    const data = new AdminAppearanceTransformer({
      theme,
      mailConfigured: mail.configured,
      extensionPages: pages.map((page) => ({ ...page })),
    }).toObject()

    return ctx.inertia.render('admin/appearance', {
      ...pageMessages(ctx.i18n, 'admin'),
      ...data,
    })
  }

  async update(ctx: HttpContext) {
    const payload = await ctx.request.validateUsing(adminThemeValidator)
    await this.themeService.saveInstanceTheme(
      { userId: ctx.auth.getUserOrFail().id, via: 'admin' },
      payload
    )
    return ctx.response.redirect().back()
  }
}
