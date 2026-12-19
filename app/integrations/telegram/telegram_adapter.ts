import type { Bot, Context } from 'grammy'
import type { Update } from 'grammy/types'
import logger from '@adonisjs/core/services/logger'
import { ChannelAdapter, type UnifiedInboundMessage } from '#contracts/channel_adapter'
import { normalizeTelegramUpdate } from '#integrations/telegram/normalize_update'

export type InboundMessageHandler = (message: UnifiedInboundMessage) => Promise<void>

/**
 * grammY-backed Telegram adapter (CH-20). One bot middleware normalizes
 * every update and forwards it to the ingest handler, so webhook and
 * polling (CH-21, CH-22) share the exact same path. When no bot token is
 * configured there is no `Bot` instance and updates go straight through
 * the normalizer — the webhook route still verifies the secret token and
 * persists, it just never talks to Telegram.
 */
export default class TelegramAdapter extends ChannelAdapter {
  constructor(
    private bot: Bot<Context> | null,
    private handler: InboundMessageHandler
  ) {
    super()
    if (this.bot) {
      this.bot.use(async (ctx) => {
        const normalized = normalizeTelegramUpdate(ctx.update)
        if (normalized) {
          await this.handler(normalized)
        }
      })
      // Log and continue: grammY's recommended posture, and the only safe
      // one for polling — rethrowing here would kill the receive loop on
      // the first bad update. This handler is NOT the webhook error path:
      // `bot.handleUpdate` throws the `BotError` straight to our caller
      // without invoking this handler, so webhook persistence failures
      // still surface as a 500 from the controller (CH-13). Only the
      // underlying error is logged — never the `BotError` wrapper, whose
      // `ctx` carries the update (message text) — and only update
      // id/type identify the failing update.
      this.bot.catch((error) => {
        const update = error.ctx.update
        const updateType = Object.keys(update).find((key) => key !== 'update_id') ?? 'unknown'
        logger
          .use('app')
          .error(
            { updateId: update.update_id, updateType, err: error.error },
            'Telegram update handling failed'
          )
      })
    }
  }

  async handleUpdate(update: unknown): Promise<void> {
    if (typeof update !== 'object' || update === null) {
      return
    }

    // grammY's `Update` is the boundary type: the webhook controller hands
    // us the parsed JSON body, and the normalizer only reads fields
    // defensively (missing pieces normalize to `null` and are dropped).
    const telegramUpdate = update as Update

    if (this.bot && this.botInfoAvailable()) {
      await this.bot.handleUpdate(telegramUpdate)
      return
    }

    const normalized = normalizeTelegramUpdate(telegramUpdate)
    if (normalized) {
      await this.handler(normalized)
    }
  }

  async startPolling(): Promise<void> {
    if (!this.bot) {
      return
    }
    await this.bot.start({ allowed_updates: ['message', 'callback_query'] })
  }

  async stopPolling(): Promise<void> {
    if (this.bot?.isRunning()) {
      await this.bot.stop()
    }
  }

  /** Fire-and-forget `getMe` so `bot.handleUpdate` is usable over webhooks. */
  async initBotInfo(): Promise<void> {
    if (this.bot && !this.botInfoAvailable()) {
      await this.bot.init()
    }
  }

  private botInfoAvailable(): boolean {
    try {
      void this.bot?.botInfo
      return true
    } catch {
      return false
    }
  }
}
