export type TelegramWebhookFailureReason = 'invalid_token' | 'rejected' | 'network'

export interface TelegramWebhookInfo {
  url: string | null
  pendingUpdateCount: number
  lastErrorMessage: string | null
  lastErrorAt: Date | null
}

/**
 * A failed webhook operation. Carries only the failure class — never
 * the token, the secret, or the raw provider payload (SCR-05).
 * `description` is set only for `rejected` failures from Telegram's
 * `error.description`, which holds no secret.
 */
export class TelegramWebhookError extends Error {
  public description?: string

  constructor(
    public reason: TelegramWebhookFailureReason,
    options?: { cause?: unknown; description?: string }
  ) {
    super(`Telegram webhook operation failed: ${reason}`)
    this.name = 'TelegramWebhookError'
    if (options?.description !== undefined) {
      this.description = options.description
    }
    if (options?.cause !== undefined) {
      this.cause = options.cause
    }
  }
}

/**
 * The one seam for managing a Telegram bot webhook (`setWebhook` /
 * `deleteWebhook` / `getWebhookInfo`): an abstract class as the
 * container token, bound to the grammY-backed implementation by the
 * Telegram provider (ARC-21). Tests swap in a fake instead of calling
 * Telegram. The token and secret arguments are in-memory only and
 * must never be logged or persisted by implementations.
 */
export default abstract class TelegramWebhookClient {
  abstract setWebhook(token: string, options: { url: string; secretToken: string }): Promise<void>
  abstract deleteWebhook(token: string): Promise<void>
  abstract getWebhookInfo(token: string): Promise<TelegramWebhookInfo>
}
