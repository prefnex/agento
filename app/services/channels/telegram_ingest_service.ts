import { timingSafeEqual } from 'node:crypto'
import { inject } from '@adonisjs/core'
import app from '@adonisjs/core/services/app'
import logger from '@adonisjs/core/services/logger'
import i18nManager from '@adonisjs/i18n/services/main'
import { ChannelAdapter, type UnifiedInboundMessage } from '#contracts/channel_adapter'
import type ChannelIdentity from '#models/channel_identity'
import ChannelIdentityRepository from '#repositories/channels/channel_identity_repository'
import ChannelLinkService from '#services/channels/channel_link_service'
import TelegramConfigService from '#services/channels/telegram_config_service'
import ChannelMessageService from '#services/conversations/channel_message_service'
import OutboundDeliveryService from '#services/channels/outbound_delivery_service'
import SecretTextDetector from '#services/secrets/secret_text_detector'
import UserRecipientService from '#services/account/user_recipient_service'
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
    private linkService: ChannelLinkService,
    private detector: SecretTextDetector,
    private outbound: OutboundDeliveryService,
    private recipients: UserRecipientService,
    private telegramConfig: TelegramConfigService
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
    await this.verifySecretToken(secretHeader)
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
          // K041-R7: screen the remaining text after the link-code
          // redaction (storage only — /start paths never join the
          // guidance-reply flow).
          message: this.screenAfterStartRedaction(message),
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

    if (message.kind === 'reaction') {
      await this.channelMessages.recordChannelMessage({
        userId: identity.userId,
        channelIdentityId: identity.id,
        message,
      })
      return
    }

    if (isStartMessage(message)) {
      await this.recordAlreadyLinkedStart(message, identity.userId, identity.id)
      return
    }

    // K041 (SCR-06): screen user text/caption for credential-shaped
    // values BEFORE recording — the stored row and the outbox job
    // snapshot both derive from this object, so a redacted copy means
    // the value never persists anywhere. `/start` handling above is
    // unchanged (the link-code redaction owns that path).
    const { screened, detected } = this.screenForSecrets(message)
    const outcome = await this.channelMessages.recordChannelMessage({
      userId: identity.userId,
      channelIdentityId: identity.id,
      message: screened,
    })
    if (detected && outcome === 'recorded') {
      await this.queueSecretGuidance(identity)
    }
  }

  /**
   * `/start` storage screening (K041-R7): link-code redaction first
   * (K035-R2 owns that token), then the secret detector over whatever
   * text remains. Storage-only — no guidance reply is queued on
   * `/start` paths; the already-linked/invalid replies stay as they
   * were.
   */
  private screenAfterStartRedaction(message: UnifiedInboundMessage): UnifiedInboundMessage {
    return this.screenForSecrets(redactStartCode(message)).screened
  }

  /**
   * Runs the chat secret detector over the user-supplied text fields
   * (text body, file caption). Returns the original message untouched
   * when nothing credential-shaped was found.
   */
  private screenForSecrets(message: UnifiedInboundMessage): {
    screened: UnifiedInboundMessage
    detected: boolean
  } {
    if (message.kind === 'text' && message.text) {
      const { redactedText, detected } = this.detector.redact(message.text)
      return {
        screened: detected ? { ...message, text: redactedText } : message,
        detected,
      }
    }
    if (message.kind === 'file' && message.caption) {
      const { redactedText, detected } = this.detector.redact(message.caption)
      return {
        screened: detected ? { ...message, caption: redactedText } : message,
        detected,
      }
    }
    return { screened: message, detected: false }
  }

  /**
   * Queues the localized "delete that message and use the secure
   * settings page" guidance (SCR-06) as a transactional
   * `security_notice` send. A failed enqueue is logged keyed-only and
   * swallowed: the message is already recorded redacted, and failing
   * the webhook would only make Telegram redeliver into the dedupe
   * wall. The detected text itself is never logged.
   */
  private async queueSecretGuidance(identity: ChannelIdentity): Promise<void> {
    logger
      .use('app')
      .warn(
        { userId: identity.userId, channel: identity.channel },
        'Secret-shaped chat message detected and redacted before recording'
      )
    try {
      const recipient = await this.recipients.findRecipientById(identity.userId)
      const text = i18nManager
        .locale(recipient?.locale ?? 'en')
        .t('common.secrets.chatSecretGuidance')
      await this.outbound.send(
        {
          id: identity.id,
          userId: identity.userId,
          channel: identity.channel,
          externalId: identity.externalId,
          notificationsEnabled: identity.notificationsEnabled,
          approvalsEnabled: identity.approvalsEnabled,
        },
        text,
        { kind: 'security_notice' }
      )
    } catch {
      logger
        .use('app')
        .warn(
          { userId: identity.userId, channel: identity.channel },
          'Secret guidance reply could not be queued'
        )
    }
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
      // K041-R7: same storage-only screening as the linked-now path —
      // the code redaction runs first, then the detector screens what
      // remains of the text before it is recorded.
      message: this.screenAfterStartRedaction(message),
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

  private async verifySecretToken(secretHeader: string | undefined): Promise<void> {
    const configured = await this.telegramConfig.getWebhookSecret()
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
