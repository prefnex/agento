import type { ApplicationService } from '@adonisjs/core/types'
import logger from '@adonisjs/core/services/logger'
import { Bot } from 'grammy'
import env from '#start/env'
import { ChannelAdapter } from '#contracts/channel_adapter'
import { ChannelSender } from '#contracts/channel_sender'
import TelegramBotProbe from '#contracts/telegram_bot_probe'
import TelegramWebhookClient from '#contracts/telegram_webhook_client'
import GrammyTelegramBotProbe from '#integrations/telegram/telegram_bot_probe'
import GrammyTelegramWebhookClient from '#integrations/telegram/telegram_webhook_client'
import TelegramAdapter from '#integrations/telegram/telegram_adapter'
import TelegramSender from '#integrations/telegram/telegram_sender'
import TelegramIngestService from '#services/channels/telegram_ingest_service'
import TelegramConfigService from '#services/channels/telegram_config_service'
import ActivityService from '#services/activity/activity_service'
import InstanceSettingStoreService from '#services/settings/instance_setting_store_service'

/**
 * Binds the {@link ChannelAdapter} contract to the grammY-backed Telegram
 * adapter, {@link ChannelSender} to its outbound half (ARC-21), and
 * `TelegramConfigService`/`TelegramBotProbe` for the dashboard config
 * (K060). One shared `Bot` serves both directions. The bot is resolved
 * per call through `TelegramConfigService` (dashboard value → env), so
 * saving a token in the dashboard takes effect without a restart and a
 * process with no token anywhere still boots — sending then fails as
 * `not_configured`. Polling (CH-22) is opt-in via `TELEGRAM_POLLING=true`
 * for self-hosted instances without a domain; the webhook stays the
 * default and the only mode the Cloud runs (CH-21). The token itself is
 * a secret: it is never logged (SCR-05).
 */
export default class TelegramProvider {
  private adapter: TelegramAdapter | undefined
  private botCache: { token: string; bot: Bot } | null = null

  constructor(protected app: ApplicationService) {}

  register(): void {
    // Singleton so the config service's 30s cache is shared across every
    // caller and invalidated on save (MailSettingsProvider precedent).
    this.app.container.singleton(TelegramConfigService, async (resolver) => {
      const store = await resolver.make(InstanceSettingStoreService)
      const activity = await resolver.make(ActivityService)
      return new TelegramConfigService(store, activity)
    })

    this.app.container.singleton(TelegramBotProbe, () => new GrammyTelegramBotProbe())

    this.app.container.singleton(TelegramWebhookClient, () => new GrammyTelegramWebhookClient())

    this.app.container.singleton(ChannelAdapter, async () => {
      this.adapter = new TelegramAdapter(
        () => this.resolveBot(),
        async (message) => {
          const ingest = await this.app.container.make(TelegramIngestService)
          await ingest.recordInbound(message)
        }
      )
      return this.adapter
    })
    this.app.container.singleton(ChannelSender, async () => {
      return new TelegramSender(() => this.resolveBot())
    })
  }

  /**
   * The shared grammY bot for the currently resolved token, created
   * afresh only when the token changes; `null` without a token.
   */
  private async resolveBot(): Promise<Bot | null> {
    const config = await this.app.container.make(TelegramConfigService)
    const token = await config.getBotToken()
    if (!token) {
      this.botCache = null
      return null
    }
    if (this.botCache?.token === token) {
      return this.botCache.bot
    }
    const bot = new Bot(token)
    this.botCache = { token, bot }
    return bot
  }

  async boot(): Promise<void> {
    let adapter: TelegramAdapter
    try {
      const config = await this.app.container.make(TelegramConfigService)
      if (!(await config.getBotToken())) {
        return
      }
      const resolved = await this.app.container.make(ChannelAdapter)
      if (!(resolved instanceof TelegramAdapter)) {
        return
      }
      adapter = resolved
    } catch {
      // The settings table may not exist yet (first boot) or the DB may
      // be briefly unavailable: polling/init are best-effort at boot,
      // the webhook path resolves the token per request afterwards.
      // Silent on purpose: the logger is not reliably available this
      // early in provider boot (test processes surface exactly that).
      return
    }

    if (env.get('TELEGRAM_POLLING') === true) {
      // Single-instance mode (CH-22): one process polls, one bot token.
      void adapter.startPolling().catch((error: unknown) => {
        logger.use('app').error({ err: error }, 'Telegram polling stopped with an error')
      })
      return
    }

    // Warm the bot info so webhook `handleUpdate` works without a network
    // call on the first request. Best-effort: failures leave the direct
    // normalizer path in place and are retried on the next boot.
    void adapter.initBotInfo().catch((error: unknown) => {
      logger.use('app').warn({ err: error }, 'Telegram bot initialisation failed; continuing')
    })
  }

  async shutdown(): Promise<void> {
    await this.adapter?.stopPolling()
  }
}
