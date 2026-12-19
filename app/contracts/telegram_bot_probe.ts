export type TelegramProbeFailureReason = 'invalid_token' | 'network'

/**
 * A failed `getMe` probe. Carries only the failure class — never the
 * token or the provider payload (SCR-05).
 */
export class TelegramProbeError extends Error {
  constructor(
    public reason: TelegramProbeFailureReason,
    options?: { cause?: unknown }
  ) {
    super(`Telegram getMe failed: ${reason}`)
    this.name = 'TelegramProbeError'
    if (options?.cause !== undefined) {
      this.cause = options.cause
    }
  }
}

/**
 * The one seam for probing a Telegram bot token (`getMe`, CH-20..22):
 * an abstract class as the container token, bound to the grammY-backed
 * implementation by the Telegram provider (ARC-21). Tests swap in a
 * fake instead of calling Telegram. The token argument is in-memory
 * only and must never be logged or persisted by implementations.
 */
export default abstract class TelegramBotProbe {
  abstract getMe(token: string): Promise<{ username: string | null }>
}
