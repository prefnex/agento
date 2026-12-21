import { Bot, GrammyError } from 'grammy'
import TelegramWebhookClient, {
  TelegramWebhookError,
  type TelegramWebhookInfo,
} from '#contracts/telegram_webhook_client'

function toWebhookError(error: unknown): TelegramWebhookError {
  if (error instanceof GrammyError) {
    if (error.error_code === 401 || error.error_code === 404) {
      return new TelegramWebhookError('invalid_token', { cause: error })
    }
    if (error.error_code === 400) {
      return new TelegramWebhookError('rejected', {
        cause: error,
        description: error.description,
      })
    }
  }
  return new TelegramWebhookError('network', { cause: error })
}

/**
 * grammY-backed webhook client (K080): constructs a throwaway bot for
 * the token and registers / removes / inspects the webhook. A 401/404
 * from Telegram means the token itself is wrong; a 400 means Telegram
 * rejected the parameters (e.g. a non-HTTPS URL) and its description
 * is safe to surface; everything else is a network failure. Neither
 * the token, the secret, nor the raw error payload is logged here
 * (SCR-05). Bounded with `timeoutSeconds: 10` like the probe.
 */
export default class GrammyTelegramWebhookClient extends TelegramWebhookClient {
  async setWebhook(token: string, options: { url: string; secretToken: string }): Promise<void> {
    try {
      const bot = new Bot(token, { client: { timeoutSeconds: 10 } })
      await bot.api.setWebhook(options.url, { secret_token: options.secretToken })
    } catch (error) {
      throw toWebhookError(error)
    }
  }

  async deleteWebhook(token: string): Promise<void> {
    try {
      const bot = new Bot(token, { client: { timeoutSeconds: 10 } })
      await bot.api.deleteWebhook()
    } catch (error) {
      throw toWebhookError(error)
    }
  }

  async getWebhookInfo(token: string): Promise<TelegramWebhookInfo> {
    try {
      const bot = new Bot(token, { client: { timeoutSeconds: 10 } })
      const info = await bot.api.getWebhookInfo()
      return {
        url: info.url || null,
        pendingUpdateCount: info.pending_update_count ?? 0,
        lastErrorMessage: info.last_error_message ?? null,
        lastErrorAt: info.last_error_date ? new Date(info.last_error_date * 1000) : null,
      }
    } catch (error) {
      throw toWebhookError(error)
    }
  }
}
