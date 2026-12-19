import { inject } from '@adonisjs/core'
import type { HttpContext } from '@adonisjs/core/http'
import i18nManager from '@adonisjs/i18n/services/main'
import AdminExtensions from '#contracts/extensions/admin_extensions'
import { pageMessages } from '#services/i18n/page_messages'
import MailSettingsService from '#services/settings/mail_settings_service'
import TelegramConfigService from '#services/channels/telegram_config_service'
import AdminTelegramSettingsTransformer from '#transformers/channels/admin_telegram_settings_transformer'
import {
  telegramClearValidator,
  telegramSettingsFormValidator,
  telegramTestConnectionValidator,
} from '#validators/channels/telegram_settings_validators'

const TEST_ERROR_KEYS = {
  not_configured: 'admin.channels.test.errors.notConfigured',
  invalid_token: 'admin.channels.test.errors.invalidToken',
  network: 'admin.channels.test.errors.network',
} as const

/**
 * Admin → Channels (K060): the instance Telegram bot token + webhook
 * secret, write-only — values arrive in the POST body, are encrypted
 * by the service, and are never rendered back (only presence, source
 * and the cached bot username leave the server). Instance-admin only
 * via the `middleware.admin()` route gate. Test-connection is
 * rate-limited at the route (it calls Telegram).
 */
@inject()
export default class ChannelsSettingsController {
  constructor(
    private telegramConfig: TelegramConfigService,
    private mailSettings: MailSettingsService,
    private adminExtensions: AdminExtensions
  ) {}

  private actor(ctx: HttpContext) {
    return { userId: ctx.auth.getUserOrFail().id, via: 'admin' as const }
  }

  async show(ctx: HttpContext) {
    const actor = this.actor(ctx)
    const telegram = await this.telegramConfig.getPublicStatus()
    const mail = await this.mailSettings.readPublic()
    const pages = await this.adminExtensions.pages(actor)
    const data = new AdminTelegramSettingsTransformer({
      telegram,
      mailConfigured: mail.configured,
      extensionPages: pages.map((page) => ({ ...page })),
    }).toObject()

    return ctx.inertia.render('admin/channels', {
      ...pageMessages(ctx.i18n, 'admin'),
      ...data,
    })
  }

  async update(ctx: HttpContext) {
    const payload = await ctx.request.validateUsing(telegramSettingsFormValidator)
    await this.telegramConfig.saveFromAdmin(this.actor(ctx), {
      botToken: payload.botToken,
      webhookSecret: payload.webhookSecret,
    })
    ctx.session.flash('success', ctx.i18n.t('admin.saved'))
    return ctx.response.redirect().back()
  }

  async test(ctx: HttpContext) {
    const payload = await ctx.request.validateUsing(telegramTestConnectionValidator)
    const result = await this.telegramConfig.testConnection(this.actor(ctx), payload.botToken)

    if (result.ok) {
      ctx.session.flash(
        'success',
        i18nManager
          .locale(ctx.i18n.locale)
          .t('admin.channels.test.success', { bot: result.username ?? '' })
      )
    } else {
      ctx.session.flash(
        'error',
        i18nManager.locale(ctx.i18n.locale).t(TEST_ERROR_KEYS[result.reason])
      )
    }

    return ctx.response.redirect().back()
  }

  async clear(ctx: HttpContext) {
    await ctx.request.validateUsing(telegramClearValidator)
    await this.telegramConfig.saveFromAdmin(this.actor(ctx), { clear: true })
    ctx.session.flash('success', ctx.i18n.t('admin.saved'))
    return ctx.response.redirect().back()
  }
}
