import { timingSafeEqual } from 'node:crypto'
import { inject } from '@adonisjs/core'
import app from '@adonisjs/core/services/app'
import env from '#start/env'
import { ChannelAdapter, type UnifiedInboundMessage } from '#contracts/channel_adapter'
import ChannelIdentityRepository from '#repositories/channels/channel_identity_repository'
import ChannelMessageService from '#services/conversations/channel_message_service'
import InvalidWebhookSecretException from '#exceptions/channels/invalid_webhook_secret_exception'
import WebhookNotConfiguredException from '#exceptions/channels/webhook_not_configured_exception'

/**
 * The receiving half of the Telegram adapter (CH-12, CH-13): verify the
 * secret token, normalize through the channel adapter, resolve the linked
 * account, and persist exactly once. Actor-less by design: the caller is
 * Telegram, authenticated by the secret token, not a session user.
 */
@inject()
export default class TelegramIngestService {
  constructor(
    private identities: ChannelIdentityRepository,
    private channelMessages: ChannelMessageService
  ) {}

  /**
   * Entry point for `POST /telegram/webhook`. Verifies the
   * `X-Telegram-Bot-Api-Secret-Token` header BEFORE anything is normalized
   * or persisted (CH-12): a mismatched or missing token throws, and an
   * instance with no secret configured fails closed instead of accepting
   * every request. Persistence failures propagate so the controller can
   * answer 500 and Telegram redelivers within its 24h window (CH-13).
   */
  async handleWebhook(update: unknown, secretHeader: string | undefined): Promise<void> {
    this.verifySecretToken(secretHeader)
    const adapter = await app.container.make(ChannelAdapter)
    await adapter.handleUpdate(update)
  }

  /**
   * Records one normalized update, called by the channel adapter. Senders
   * with no linked identity are dropped silently (CH-05): no message row,
   * no dedupe row, no job — and the webhook still answers 200.
   */
  async recordInbound(message: UnifiedInboundMessage): Promise<void> {
    const identity = await this.identities.findByChannelAndExternalId(
      message.channel,
      message.externalUserId
    )
    if (!identity) {
      // K035 seam: redeem a `/start <code>` link code for unlinked senders
      // HERE, before this drop, so linking works without a second ingest
      // path. Until K035 lands, unlinked updates (including `/start`)
      // write nothing (CH-05).
      return
    }

    await this.channelMessages.recordChannelMessage({
      userId: identity.userId,
      channelIdentityId: identity.id,
      message,
    })
  }

  private verifySecretToken(secretHeader: string | undefined): void {
    const configured = env.get('TELEGRAM_WEBHOOK_SECRET')?.release()
    if (!configured) {
      throw new WebhookNotConfiguredException()
    }
    if (!secretHeader) {
      throw new InvalidWebhookSecretException()
    }

    const expected = Buffer.from(configured)
    const received = Buffer.from(secretHeader)
    if (expected.length !== received.length || !timingSafeEqual(expected, received)) {
      throw new InvalidWebhookSecretException()
    }
  }
}
