import { Bot, GrammyError } from 'grammy'
import TelegramBotProbe, { TelegramProbeError } from '#contracts/telegram_bot_probe'

function isAuthFailure(error: unknown): boolean {
  return error instanceof GrammyError && (error.error_code === 401 || error.error_code === 404)
}

/**
 * grammY-backed `getMe` probe (K060): constructs a throwaway bot for
 * the candidate token and asks Telegram who it is. A 401/404 from
 * Telegram means the token itself is wrong; everything else
 * (network, 5xx, timeouts) is reported as a network failure so the
 * admin page can localize it. Neither the token nor the error payload
 * is logged here (SCR-05).
 *
 * Bounded (R1): grammY's default API timeout is 500s, which would hang
 * the admin request on a dead network — the rate limiter bounds how
 * often the test runs, not how long it takes. The throwaway bot is
 * constructed with `timeoutSeconds: 10` in its ApiClientOptions, so
 * grammY aborts the `getMe` fetch after 10s; the resulting abort error
 * is not a GrammyError auth failure, so it lands in the `network`
 * branch below like every other transport failure. (A per-call global
 * `AbortSignal.timeout()` does not type-check here: grammY's API
 * surface is typed against the bundled `abort-controller` signal.)
 */
export default class GrammyTelegramBotProbe extends TelegramBotProbe {
  async getMe(token: string): Promise<{ username: string | null }> {
    try {
      const bot = new Bot(token, { client: { timeoutSeconds: 10 } })
      const me = await bot.api.getMe()
      return { username: me.username ?? null }
    } catch (error) {
      throw new TelegramProbeError(isAuthFailure(error) ? 'invalid_token' : 'network', {
        cause: error,
      })
    }
  }
}
