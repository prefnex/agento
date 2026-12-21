import { inject } from '@adonisjs/core'
import type { HttpContext } from '@adonisjs/core/http'
import i18nManager from '@adonisjs/i18n/services/main'
import AdminExtensions from '#contracts/extensions/admin_extensions'
import { pageMessages } from '#services/i18n/page_messages'
import MailSettingsService from '#services/settings/mail_settings_service'
import TelegramConfigService from '#services/channels/telegram_config_service'
import AdminTelegramSettingsTransformer from '#transformers/channels/admin_telegram_settings_transformer'
import {
  telegramConnectValidator,
  telegramDisconnectValidator,
  telegramReregisterValidator,
  telegramRotateSecretValidator,
  telegramTestConnectionValidator,
} from '#validators/channels/telegram_settings_validators'

const TEST_ERROR_KEYS = {
  not_configured: 'admin.channels.test.errors.notConfigured',
  invalid_token: 'admin.channels.test.errors.invalidToken',
  network: 'admin.channels.test.errors.network',
} as const

const CONNECT_ERROR_KEYS = {
  invalid_token: 'admin.channels.connect.errors.invalidToken',
  rejected: 'admin.channels.connect.errors.rejected',
  network: 'admin.channels.connect.errors.network',
} as const

const ROTATE_ERROR_KEYS = {
  not_configured: 'admin.channels.rotateSecret.errors.notConfigured',
  invalid_token: 'admin.channels.rotateSecret.errors.invalidToken',
  rejected: 'admin.channels.rotateSecret.errors.rejected',
  network: 'admin.channels.rotateSecret.errors.network',
} as const

const REREGISTER_ERROR_KEYS = {
  not_configured: 'admin.channels.reregister.errors.notConfigured',
  invalid_token: 'admin.channels.reregister.errors.invalidToken',
  rejected: 'admin.channels.reregister.errors.rejected',
  network: 'admin.channels.reregister.errors.network',
} as const

const DISCONNECT_WARNING_KEYS = {
  invalid_token: 'admin.channels.disconnect.warnings.invalidToken',
  rejected: 'admin.channels.disconnect.warnings.rejected',
  network: 'admin.channels.disconnect.warnings.network',
} as const

/**
 * Admin → Channels (K060, K080): one-click Telegram connect — the
 * token is validated (`getMe`), the webhook secret is generated
 * server-side and the webhook registered automatically. Values are
 * write-only and never rendered back (only presence, source and live
 * webhook status leave the server). Instance-admin only via the
 * `middleware.admin()` route gate. Telegram-calling actions are
 * rate-limited at the route.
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

  private localized(ctx: HttpContext, key: string): string {
    return i18nManager.locale(ctx.i18n.locale).t(key)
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

  async connect(ctx: HttpContext) {
    const payload = await ctx.request.validateUsing(telegramConnectValidator)
    const result = await this.telegramConfig.connect(this.actor(ctx), payload.botToken)

    if (result.ok) {
      ctx.session.flash('success', this.localized(ctx, 'admin.channels.connect.success'))
    } else {
      let message = this.localized(ctx, CONNECT_ERROR_KEYS[result.reason])
      if (result.reason === 'rejected' && result.description) {
        message = `${message} ${result.description}`
      }
      ctx.session.flash('error', message)
    }

    return ctx.response.redirect().back()
  }

  async rotateSecret(ctx: HttpContext) {
    await ctx.request.validateUsing(telegramRotateSecretValidator)
    const result = await this.telegramConfig.rotateSecret(this.actor(ctx))

    if (result.ok) {
      ctx.session.flash('success', this.localized(ctx, 'admin.channels.rotateSecret.success'))
    } else {
      let message = this.localized(ctx, ROTATE_ERROR_KEYS[result.reason])
      if (result.reason === 'rejected' && result.description) {
        message = `${message} ${result.description}`
      }
      ctx.session.flash('error', message)
    }

    return ctx.response.redirect().back()
  }

  async reregister(ctx: HttpContext) {
    await ctx.request.validateUsing(telegramReregisterValidator)
    const result = await this.telegramConfig.reregisterWebhook(this.actor(ctx))

    if (result.ok) {
      ctx.session.flash('success', this.localized(ctx, 'admin.channels.reregister.success'))
    } else {
      let message = this.localized(ctx, REREGISTER_ERROR_KEYS[result.reason])
      if (result.reason === 'rejected' && result.description) {
        message = `${message} ${result.description}`
      }
      ctx.session.flash('error', message)
    }

    return ctx.response.redirect().back()
  }

  async disconnect(ctx: HttpContext) {
    await ctx.request.validateUsing(telegramDisconnectValidator)
    const result = await this.telegramConfig.disconnect(this.actor(ctx))

    let message = this.localized(ctx, 'admin.channels.disconnect.success')
    if (result.warning) {
      message = `${message} ${this.localized(ctx, DISCONNECT_WARNING_KEYS[result.warning])}`
    }
    ctx.session.flash('success', message)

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
}
