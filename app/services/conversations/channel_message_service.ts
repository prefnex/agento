import { inject } from '@adonisjs/core'
import { DateTime } from 'luxon'
import type { TransactionClientContract } from '@adonisjs/lucid/types/database'
import db from '@adonisjs/lucid/services/db'
import logger from '@adonisjs/core/services/logger'
import type { UnifiedInboundMessage } from '#contracts/channel_adapter'
import ConversationRepository from '#repositories/conversations/conversation_repository'
import MessageRepository from '#repositories/conversations/message_repository'
import MessageReactionRepository from '#repositories/conversations/message_reaction_repository'
import ConversationService from '#services/conversations/conversation_service'
import OutboxService from '#services/queue/outbox_service'
import { LiveUpdates } from '#contracts/live_updates'
import { telegramInboundJob } from '#jobs/channels/telegram_inbound_job'

export type RecordChannelMessageOutcome = 'recorded' | 'duplicate'

/**
 * Internal rollback signal: thrown inside the ingest transaction when the
 * dedupe insert loses the race (DAC-41), so the managed transaction rolls
 * back every row written for this update and the caller reports a duplicate
 * instead of an error.
 */
class DuplicateUpdateSignal extends Error {}

/**
 * Records one normalized channel update (CH-10, CH-11, CH-13): conversation
 * resolve-or-create, message row, dedupe key, `last_message_at` touch and
 * the outbox descriptor are written in ONE transaction (DAC-41, QL-20).
 * A replayed update writes zero rows and reports `'duplicate'`; the webhook
 * still answers 200 so Telegram stops retrying.
 *
 * Lives in the conversations module (not channels) because ARC-31 forbids
 * the channels service from importing this module's repositories; the
 * channels ingest service reaches it through this service instead.
 */
@inject()
export default class ChannelMessageService {
  constructor(
    private conversations: ConversationRepository,
    private messages: MessageRepository,
    private outbox: OutboxService,
    private conversationService: ConversationService,
    private reactions: MessageReactionRepository,
    private liveUpdates: LiveUpdates
  ) {}

  /**
   * Resolve-or-create the identity's channel conversation inside a
   * caller-owned transaction (K035 link redeem creates the identity and
   * its conversation atomically; the channels module reaches the
   * conversations repository only through this service per ARC-31).
   */
  async resolveOrCreateChannelConversation(
    userId: string,
    channelIdentityId: string,
    trx: TransactionClientContract
  ) {
    // K038: ConversationService owns conversation lifecycle; this delegate
    // keeps the K035 link-redeem call site (channels -> conversations via
    // service, ARC-31) unchanged.
    return this.conversationService.getOrCreateChannelConversation(userId, channelIdentityId, trx)
  }

  async recordChannelMessage(input: {
    userId: string
    channelIdentityId: string
    message: UnifiedInboundMessage
  }): Promise<RecordChannelMessageOutcome> {
    const { userId, channelIdentityId, message } = input

    try {
      await db.transaction(async (trx) => {
        const conversation = await this.conversations.resolveOrCreateChannelConversation(
          userId,
          channelIdentityId,
          trx
        )

        // K084 / OVR-52: inbound reactions replace the user's reaction set
        // on the referenced message in one transaction, with no outbox job
        // and no assistant run.
        if (message.kind === 'reaction') {
          const inserted = await this.messages.insertDedupeKey(
            {
              channel: message.channel,
              externalChatId: message.externalChatId,
              externalMessageId: `reaction:${message.updateId ?? message.externalMessageId ?? ''}`,
              userId,
              conversationId: conversation.id,
              messageId: null,
            },
            trx
          )
          if (!inserted) {
            throw new DuplicateUpdateSignal()
          }
          if (!message.externalMessageId) {
            return
          }
          const target = await this.messages.findByExternalId(
            userId,
            message.channel,
            message.externalMessageId,
            trx
          )
          if (!target) {
            // K084-R5: a reaction on a message we never stored (sent before the
            // account was linked, or already purged) is dropped, but visibly.
            logger.info(
              { userId, channel: message.channel, externalMessageId: message.externalMessageId },
              'Reaction target message not found; reaction dropped'
            )
            return
          }
          await this.reactions.replaceForActor(
            userId,
            target.conversationId,
            target.id,
            target.createdAt,
            message.channel,
            'user',
            (message.reactions ?? []).map((item) =>
              'emoji' in item
                ? { emoji: item.emoji, fallback: item.emoji }
                : { customEmojiId: item.customEmojiId, fallback: '✨' }
            ),
            trx
          )
          return
        }

        // K083 / OVR-50: resolve reply link to our stored message when known,
        // otherwise retain the channel's excerpt in `reply_quote`.
        let replyToMessageId: string | null = null
        let replyQuote: string | null = null
        if (message.kind !== 'callback' && message.replyTo) {
          const replied = await this.messages.findByExternalId(
            userId,
            message.channel,
            message.replyTo.externalMessageId,
            trx
          )
          if (replied) {
            replyToMessageId = replied.id
          } else {
            replyQuote = message.replyTo.quote ? message.replyTo.quote.slice(0, 500) : null
          }
        }

        // Callbacks are actions on an existing message, not chat turns, and
        // `messages.input_type` has no callback value (database.md section
        // 3): they record only the dedupe key + outbox descriptor below.
        const stored =
          message.kind === 'callback'
            ? null
            : await this.messages.createMessage(
                {
                  userId,
                  conversationId: conversation.id,
                  role: 'user',
                  channel: message.channel,
                  externalMessageId: message.externalMessageId,
                  inputType: message.kind,
                  content:
                    message.kind === 'text'
                      ? (message.text ?? null)
                      : message.kind === 'file'
                        ? (message.caption ?? null)
                        : null,
                  attachmentSummary:
                    message.kind === 'file'
                      ? {
                          file_name: message.fileRef?.fileName ?? null,
                          mime_type: message.fileRef?.mimeType ?? null,
                          // File identity (FIL-20): enough to fetch the file
                          // later without downloading it at ingest time.
                          file_id: message.fileRef?.fileId ?? null,
                          file_unique_id: message.fileRef?.fileUniqueId ?? null,
                        }
                      : null,
                  replyToMessageId,
                  replyQuote,
                },
                trx
              )

        const inserted = await this.messages.insertDedupeKey(
          {
            channel: message.channel,
            // Telegram message ids are unique per chat only (CH-11), so the
            // chat id is part of the dedupe PK. Callback rows key on the
            // globally-unique callback id in `externalMessageId` and carry
            // the originating chat id here (empty for inline callbacks).
            externalChatId: message.externalChatId,
            externalMessageId:
              message.kind === 'callback'
                ? (message.callbackId ?? message.externalMessageId ?? '')
                : (message.externalMessageId ?? ''),
            userId,
            conversationId: conversation.id,
            messageId: stored?.id ?? null,
          },
          trx
        )
        if (!inserted) {
          throw new DuplicateUpdateSignal()
        }

        if (stored) {
          await this.conversations.touchLastMessageAt(conversation.id, DateTime.now(), trx)
          // K091 (RT-04): inbound channel messages reach the open
          // site pages through the same post-commit event as every
          // other write path (reactions/callbacks store no message
          // and never reach this branch). A duplicate update throws
          // below/above and rolls back, so no event fires for it.
          trx.after('commit', () => {
            this.liveUpdates.conversationChanged(userId, conversation.id)
          })
        }

        // The outbox payload is the job's input snapshot, kept in full on
        // purpose: callbacks have no `messages` row and files are not
        // downloaded here, so for those kinds this payload (plus the
        // attachment summary) is the only durable record until the
        // consumer (K039) acts. For text/voice the duplication with the
        // `messages` row is intentional — the row is the record, the
        // payload is the snapshot the job was enqueued with.
        await this.outbox.add(
          userId,
          telegramInboundJob.name,
          {
            userId,
            conversationId: conversation.id,
            ...(stored ? { messageId: stored.id } : {}),
            channel: message.channel,
            externalUserId: message.externalUserId,
            externalChatId: message.externalChatId,
            externalMessageId: message.externalMessageId,
            kind: message.kind,
            ...(message.text !== undefined ? { text: message.text } : {}),
            ...(message.caption !== undefined ? { caption: message.caption } : {}),
            ...(message.fileRef !== undefined ? { fileRef: message.fileRef } : {}),
            ...(message.callbackData !== undefined ? { callbackData: message.callbackData } : {}),
            ...(message.callbackId !== undefined ? { callbackId: message.callbackId } : {}),
            ...(message.senderDisplayName !== undefined
              ? { senderDisplayName: message.senderDisplayName }
              : {}),
          },
          trx
        )
      })
      return 'recorded'
    } catch (error) {
      if (error instanceof DuplicateUpdateSignal) {
        return 'duplicate'
      }
      throw error
    }
  }
}
