import type { ApplicationService } from '@adonisjs/core/types'
import logger from '@adonisjs/core/services/logger'
import { Bot } from 'grammy'
import env from '#start/env'
import { ChannelAdapter } from '#contracts/channel_adapter'
import TelegramAdapter from '#integrations/telegram/telegram_adapter'
import TelegramIngestService from '#services/channels/telegram_ingest_service'

/**
 * Binds the {@link ChannelAdapter} contract to the grammY-backed Telegram
 * adapter (ARC-21). The bot is created only when `TELEGRAM_BOT_TOKEN` is
 * configured — booting (and the test suite) never depends on a token or on
 * Telegram being reachable. Polling (CH-22) is opt-in via
 * `TELEGRAM_POLLING=true` for self-hosted instances without a domain; the
 * webhook stays the default and the only mode the Cloud runs (CH-21).
 * The token itself is a secret: it is never logged (SCR-05).
 */
export default class TelegramProvider {
  private adapter: TelegramAdapter | undefined

  constructor(protected app: ApplicationService) {}

  register(): void {
    this.app.container.singleton(ChannelAdapter, () => {
      const token = env.get('TELEGRAM_BOT_TOKEN')?.release()
      const bot = token ? new Bot(token) : null
      this.adapter = new TelegramAdapter(bot, async (message) => {
        const ingest = await this.app.container.make(TelegramIngestService)
        await ingest.recordInbound(message)
      })
      return this.adapter
    })
  }

  async boot(): Promise<void> {
    const token = env.get('TELEGRAM_BOT_TOKEN')?.release()
    if (!token) {
      return
    }

    const adapter = await this.app.container.make(ChannelAdapter)
    if (!(adapter instanceof TelegramAdapter)) {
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
