import vine from '@vinejs/vine'
import app from '@adonisjs/core/services/app'
import logger from '@adonisjs/core/services/logger'
import db from '@adonisjs/lucid/services/db'
import { defineJob } from '#jobs/define_job'
import { assistantTurnJob, BURST_DEBOUNCE_MS } from '#jobs/conversations/assistant_turn_job'
import OutboxService from '#services/queue/outbox_service'

/**
 * The outbox job written in the same transaction as an ingested Telegram
 * update (QL-20, CH-13). The payload is the typed contract K035 (link-code
 * redeem) and K039 (assistant run) consume; the {@link UnifiedInboundMessage}
 * fields are flattened in so the consumer never needs the raw Telegram update.
 *
 * K039: text/voice/file updates dispatch the assistant turn job
 * (burst-debounced); callbacks are logged and left for K040's button
 * handling.
 */
export const telegramInboundJob = defineJob({
  name: 'channel.telegram.inbound',
  queue: 'interactive',
  version: 1,
  payload: vine.create({
    userId: vine.string().uuid(),
    conversationId: vine.string().uuid(),
    messageId: vine.string().uuid().optional(),
    channel: vine.string().trim().minLength(1),
    externalUserId: vine.string().trim().minLength(1),
    // Empty only for inline-mode callbacks with no originating chat; the
    // consumer (K040) resolves those by callbackId instead.
    externalChatId: vine.string(),
    externalMessageId: vine.string().nullable().optional(),
    kind: vine.enum(['text', 'voice', 'file', 'callback'] as const),
    text: vine.string().optional(),
    caption: vine.string().optional(),
    fileRef: vine
      .object({
        fileId: vine.string().trim().minLength(1),
        fileUniqueId: vine.string().optional(),
        fileName: vine.string().optional(),
        mimeType: vine.string().optional(),
        fileSize: vine.number().optional(),
      })
      .optional(),
    callbackData: vine.string().optional(),
    callbackId: vine.string().optional(),
    senderDisplayName: vine.string().optional(),
  }),
  async handle(data) {
    // Callbacks are actions on an existing message (approval buttons,
    // K040), not chat turns: nothing to answer here yet. Warn (not
    // debug) so an unhandled callback stays visible in logs; only
    // ids/kind are logged, never message content.
    if (data.kind === 'callback') {
      logger
        .use('app')
        .warn(
          { userId: data.userId, conversationId: data.conversationId, kind: data.kind },
          'Telegram callback received; button handling lands in K040'
        )
      return
    }

    // Text, voice and file updates start an assistant turn (K039):
    // the turn job debounces bursts (QL-12) and answers voice/file
    // with the localized not-yet-supported reply. The dispatch rides
    // the outbox in its own transaction so it cannot be lost between
    // here and the queue (QL-20).
    const outbox = await app.container.make(OutboxService)
    await db.transaction(async (trx) => {
      await outbox.add(
        data.userId,
        assistantTurnJob.name,
        {
          userId: data.userId,
          conversationId: data.conversationId,
          ...(data.messageId ? { triggerMessageId: data.messageId } : {}),
        },
        trx,
        { delay: BURST_DEBOUNCE_MS }
      )
    })
  },
})
