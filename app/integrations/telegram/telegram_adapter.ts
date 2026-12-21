import type { Bot, Context } from 'grammy'
import type { Update } from 'grammy/types'
import logger from '@adonisjs/core/services/logger'
import { ChannelAdapter, type UnifiedInboundMessage } from '#contracts/channel_adapter'
import { normalizeTelegramUpdate } from '#integrations/telegram/normalize_update'
import { TELEGRAM_ALLOWED_UPDATES } from '#integrations/telegram/allowed_updates'

export type InboundMessageHandler = (message: UnifiedInboundMessage) => Promise<void>

/** Resolves the current grammY bot (or null) — dashboard token included (K060). */
export type BotResolver = () => Promise<Bot<Context> | null>

/**
 * grammY-backed Telegram adapter (CH-20). One bot middleware normalizes
 * every update and forwards it to the ingest handler, so webhook and
 * polling (CH-21, CH-22) share the exact same path. When no bot token is
 * configured there is no `Bot` instance and updates go straight through
 * the normalizer — the webhook route still verifies the secret token and
 * persists, it just never talks to Telegram.
 *
 * The bot is either fixed at construction (tests) or resolved per call
 * through a {@link BotResolver} (production): the provider resolves
 * through `TelegramConfigService`, so a token saved in the dashboard
 * takes effect without a restart and each fresh bot gets the middleware
 * attached exactly once.
 */
export default class TelegramAdapter extends ChannelAdapter {
  private attachedBots = new WeakSet<Bot<Context>>()
  /**
   * The exact bot instance `startPolling()` started (R2). Tracked
   * separately from per-call resolution: after a dashboard token
   * change, resolution swaps to the new bot for webhook/sender work,
   * but shutdown must still stop the retired bot whose polling loop
   * is actually running — never whichever bot resolved last.
   */
  private pollingBot: Bot<Context> | null = null

  constructor(
    private botSource: Bot<Context> | null | BotResolver,
    private handler: InboundMessageHandler
  ) {
    super()
    if (!this.isResolver(this.botSource) && this.botSource) {
      this.ensureAttached(this.botSource)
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
    const bot = await this.resolveBot()

    if (bot && this.botInfoAvailable(bot)) {
      await bot.handleUpdate(telegramUpdate)
      return
    }

    const normalized = normalizeTelegramUpdate(telegramUpdate)
    if (normalized) {
      await this.handler(normalized)
    }
  }

  async startPolling(): Promise<void> {
    const bot = await this.resolveBot()
    if (!bot) {
      return
    }
    this.pollingBot = bot
    await bot.start({ allowed_updates: [...TELEGRAM_ALLOWED_UPDATES] })
  }

  async stopPolling(): Promise<void> {
    const bot = this.pollingBot
    this.pollingBot = null
    if (bot?.isRunning()) {
      await bot.stop()
    }
  }

  /** Fire-and-forget `getMe` so `bot.handleUpdate` is usable over webhooks. */
  async initBotInfo(): Promise<void> {
    const bot = await this.resolveBot()
    if (bot && !this.botInfoAvailable(bot)) {
      await bot.init()
    }
  }

  private isResolver(source: Bot<Context> | null | BotResolver): source is BotResolver {
    return typeof source === 'function'
  }

  private async resolveBot(): Promise<Bot<Context> | null> {
    if (this.isResolver(this.botSource)) {
      const bot = await this.botSource()
      if (bot) {
        this.ensureAttached(bot)
      }
      return bot
    }
    return this.botSource
  }

  private ensureAttached(bot: Bot<Context>): void {
    if (this.attachedBots.has(bot)) {
      return
    }
    this.attachedBots.add(bot)
    bot.use(async (ctx) => {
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
    bot.catch((error) => {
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

  private botInfoAvailable(bot: Bot<Context> | null): boolean {
    try {
      void bot?.botInfo
      return true
    } catch {
      return false
    }
  }
}
