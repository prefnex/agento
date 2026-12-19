import vine from '@vinejs/vine'
import logger from '@adonisjs/core/services/logger'
import { defineJob } from '#jobs/define_job'

/**
 * The outbox job written in the same transaction as an ingested Telegram
 * update (QL-20, CH-13). The payload is the typed contract K035 (link-code
 * redeem) and K039 (assistant run) consume; the {@link UnifiedInboundMessage}
 * fields are flattened in so the consumer never needs the raw Telegram update.
 *
 * The handler is intentionally a no-op for now: it exists because
 * `OutboxService.add` refuses unregistered job names, so the definition must
 * be registered before K039 can replace this handler with the assistant run.
 * The reconciler would otherwise retry an unknown job name forever (QL-21).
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
    // K039 replaces this with the assistant run (K035 hooks link-code redeem
    // for `callback`/text updates before the run). Nothing is acted on yet.
    // Warn (not debug) so an unhandled inbound update is visible in logs
    // until K039 lands; only ids/kind are logged, never message content.
    logger
      .use('app')
      .warn(
        { userId: data.userId, conversationId: data.conversationId, kind: data.kind },
        'Telegram inbound job received; the consuming handler lands in K039'
      )
  },
})
