import { timingSafeEqual } from 'node:crypto'
import { inject } from '@adonisjs/core'
import app from '@adonisjs/core/services/app'
import env from '#start/env'
import { ChannelAdapter, type UnifiedInboundMessage } from '#contracts/channel_adapter'
import ChannelIdentityRepository from '#repositories/channels/channel_identity_repository'
import ChannelLinkService from '#services/channels/channel_link_service'
import ChannelMessageService from '#services/conversations/channel_message_service'
import InvalidWebhookSecretException from '#exceptions/channels/invalid_webhook_secret_exception'
import WebhookNotConfiguredException from '#exceptions/channels/webhook_not_configured_exception'

/**
 * Extracts the link code from a `/start <code>` text update (K035), or
 * null for anything else. Telegram also delivers deep-link starts as
 * `/start <code>` (and group starts as `/start@BotName <code>`), so
 * these shapes cover all of them, anchored at the message start.
 */
function matchStartCode(message: UnifiedInboundMessage): string | null {
  if (message.kind !== 'text' || !message.text) {
    return null
  }
  const match = /^\/start(?:@[A-Za-z0-9_]+)?\s+(\S+)/.exec(message.text.trim())
  return match ? match[1] : null
}

/**
 * Any `/start` text (bare or with a code): an already-linked sender gets
 * the already-linked reply for all of them, while an unlinked sender
 * only redeems when a code is present ({@link matchStartCode}).
 */
function isStartMessage(message: UnifiedInboundMessage): boolean {
  return (
    message.kind === 'text' &&
    !!message.text &&
    /^\/start(?:@[A-Za-z0-9_]+)?(?:\s|$)/.test(message.text.trim())
  )
}

/**
 * A link code is a credential (K035-R2): it must never be persisted, so
 * the code token of a `/start <code>` text is replaced with `•••`
 * before the message is recorded (row content and outbox payload both
 * derive from this object). Non-`/start` texts pass through untouched,
 * as do bare `/start` texts (no code to redact).
 */
function redactStartCode(message: UnifiedInboundMessage): UnifiedInboundMessage {
  if (message.kind !== 'text' || !message.text) {
    return message
  }
  const redacted = message.text.replace(/^(\s*\/start(?:@[A-Za-z0-9_]+)?\s+)\S+/, '$1•••')
  return redacted === message.text ? message : { ...message, text: redacted }
}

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
    private channelMessages: ChannelMessageService,
    private linkService: ChannelLinkService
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
    const startCode = matchStartCode(message)

    if (!identity) {
      // K035: a `/start <code>` from an unlinked sender redeems before the
      // drop, so linking works without a second ingest path. A successful
      // redeem created the identity (and its conversation) transactionally;
      // this same update then records normally below. Invalid/expired
      // codes drop the message (no rows) and queue only the failure reply.
      // Unlinked non-`/start` messages stay dropped (CH-05).
      if (!startCode) {
        return
      }

      const result = await this.linkService.redeemLinkCode(startCode, {
        channel: message.channel,
        externalId: message.externalUserId,
        externalChatId: message.externalChatId,
        displayName: message.senderDisplayName ?? null,
      })

      if (result.outcome === 'linked') {
        await this.channelMessages.recordChannelMessage({
          userId: result.userId,
          channelIdentityId: result.identityId,
          message: redactStartCode(message),
        })
        return
      }

      if (result.outcome === 'already_linked') {
        // The identity appeared between the lookup above and the redeem
        // transaction (concurrent link): treat it exactly like the
        // already-linked path below.
        await this.recordAlreadyLinkedStart(message, result.userId, result.identityId)
        return
      }

      await this.linkService.queueLinkResultReply({
        userId: null,
        channel: message.channel,
        externalChatId: message.externalChatId,
        outcome: 'invalid',
      })
      return
    }

    if (isStartMessage(message)) {
      await this.recordAlreadyLinkedStart(message, identity.userId, identity.id)
      return
    }

    await this.channelMessages.recordChannelMessage({
      userId: identity.userId,
      channelIdentityId: identity.id,
      message,
    })
  }

  /**
   * Records a `/start` (code redacted, K035-R2) from an already-linked
   * sender and queues the already-linked reply. A deduped replay
   * (`duplicate`) queues nothing, so Telegram redeliveries never resend.
   */
  private async recordAlreadyLinkedStart(
    message: UnifiedInboundMessage,
    userId: string,
    channelIdentityId: string
  ): Promise<void> {
    const outcome = await this.channelMessages.recordChannelMessage({
      userId,
      channelIdentityId,
      message: redactStartCode(message),
    })

    if (outcome === 'recorded') {
      await this.linkService.queueLinkResultReply({
        userId,
        channel: message.channel,
        externalChatId: message.externalChatId,
        outcome: 'already_linked',
      })
    }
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
