import vine from '@vinejs/vine'
import app from '@adonisjs/core/services/app'
import logger from '@adonisjs/core/services/logger'
import db from '@adonisjs/lucid/services/db'
import { defineJob } from '#jobs/define_job'
import ReminderService from '#services/schedule/reminder_service'
import MonitorService from '#services/monitoring/monitor_service'
import SuggestionService from '#services/schedule/suggestion_service'
import { assistantTurnJob, BURST_DEBOUNCE_MS } from '#jobs/conversations/assistant_turn_job'
import OutboxService from '#services/queue/outbox_service'
import ApprovalService from '#services/approvals/approval_service'
import MemoryService from '#services/memory/memory_service'
import ErasureService from '#services/privacy/erasure_service'
import OutboundDeliveryService from '#services/channels/outbound_delivery_service'
import { ChannelSender } from '#contracts/channel_sender'
import { CHAT_ATTACHMENT_EXTRACT_JOB_NAME } from '#services/vault/file_understanding_service'
import ConversationService from '#services/conversations/conversation_service'

/**
 * The outbox job written in the same transaction as an ingested Telegram
 * update (QL-20, CH-13). The payload is the typed contract K035 (link-code
 * redeem) and K039 (assistant run) consume; the {@link UnifiedInboundMessage}
 * fields are flattened in so the consumer never needs the raw Telegram update.
 *
 * K039: text/voice/file updates dispatch the assistant turn job
 * (burst-debounced). K040: callback updates route approval buttons
 * (`approval:approve:<id>` / `approval:reject:<id>`) to the approval
 * layer — the sender is resolved to its linked identity, the first
 * answer wins (APR-24), and the callback is answered while sibling
 * copies close. Unknown/unlinked senders and foreign approvals are
 * ignored (APR-17/31); edit is web-only (no Edit button on channels).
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
    // K040), not chat turns. Approval button payloads decide through
    // the approval layer; anything else is logged keyed (ids only,
    // never message content) and answered with nothing.
    if (data.kind === 'callback') {
      // K040-R10: EVERY exit answers the callback query best-effort
      // (foreign id, unknown identity, unparseable data included) so
      // the client's spinner always stops; answer failures log only.
      const approvals = await app.container.make(ApprovalService)
      let answerText: string | null = null
      try {
        const outbound = await app.container.make(OutboundDeliveryService)
        const identity = await outbound.findOutboundIdentityByChannelExternalId(
          data.channel,
          data.externalUserId
        )
        if (!identity || identity.userId !== data.userId) {
          logger
            .use('app')
            .warn(
              { userId: data.userId, conversationId: data.conversationId, kind: data.kind },
              'Telegram callback from an unlinked sender ignored'
            )
          answerText = await approvals.callbackAnswerText(data.userId)
        } else if (data.callbackData?.startsWith('forget_confirm:')) {
          // K046: erasure confirm/cancel buttons decide the linked
          // owner's pending deletion request; foreign ids answer
          // "not available" inside the erasure service.
          const erasures = await app.container.make(ErasureService)
          const result = await erasures.handleChannelCallback({
            userId: identity.userId,
            callbackData: data.callbackData,
          })
          answerText = result.text
        } else if (
          data.callbackData?.startsWith('reminder_snooze:') ||
          data.callbackData?.startsWith('reminder_cancel:')
        ) {
          // K055: snooze/cancel buttons on a fired reminder decide
          // as the linked owner; foreign ids answer "not available"
          // inside the reminder service (existence hiding, K040).
          const reminders = await app.container.make(ReminderService)
          const result = await reminders.handleChannelCallback({
            userId: identity.userId,
            callbackData: data.callbackData,
          })
          answerText = result.text
        } else if (
          data.callbackData?.startsWith('monitor_extend:') ||
          data.callbackData?.startsWith('monitor_stop:') ||
          data.callbackData?.startsWith('suggestion_go:') ||
          data.callbackData?.startsWith('suggestion_no:')
        ) {
          // K057/K056: monitor expiry-ask buttons and suggestion buttons decide
          // as the linked owner; foreign ids answer "not available" inside the
          // owning service (existence hiding, K055).
          const service =
            data.callbackData?.startsWith('monitor_')
              ? await app.container.make(MonitorService)
              : await app.container.make(SuggestionService)
          const result = await service.handleChannelCallback({
            userId: identity.userId,
            callbackData: data.callbackData,
          })
          answerText = result.text
        } else if (data.callbackData?.startsWith('memory_confirm:')) {
          // K044: sensitive-memory confirmation buttons decide a
          // pending memory as the linked owner; foreign ids answer
          // "not available" inside the memory service (existence
          // hiding, same pattern as K040 approval callbacks).
          const memories = await app.container.make(MemoryService)
          const result = await memories.handleChannelCallback({
            userId: identity.userId,
            callbackData: data.callbackData,
          })
          answerText = result.text
        } else {
          const result = await approvals.handleChannelCallback({
            userId: identity.userId,
            channelIdentityId: identity.id,
            callbackData: data.callbackData,
          })
          answerText = result.text
        }
      } catch (error) {
        // A foreign approval id 404s in the service (existence
        // hiding); on a channel the press is simply ignored.
        logger.use('app').warn(
          {
            userId: data.userId,
            conversationId: data.conversationId,
            kind: data.kind,
            errName: error instanceof Error ? error.name : 'UnknownError',
          },
          'Telegram approval callback could not be decided; ignored'
        )
        answerText = await approvals.callbackAnswerText(data.userId).catch(() => null)
      }
      if (data.callbackId && answerText) {
        const sender = await app.container.make(ChannelSender)
        await sender.answerCallbackQuery(data.callbackId, answerText).catch((error: unknown) => {
          logger.use('app').warn(
            {
              userId: data.userId,
              conversationId: data.conversationId,
              kind: data.kind,
              errName: error instanceof Error ? error.name : 'UnknownError',
            },
            'Telegram callback answer failed; the decision already landed'
          )
        })
      }
      return
    }

    // Text, voice and file updates start an assistant turn (K039):
    // the turn job debounces bursts (QL-12) and answers voice/file
    // with the localized not-yet-supported reply. The dispatch rides
    // the outbox in its own transaction so it cannot be lost between
    // here and the queue (QL-20).
    const outbox = await app.container.make(OutboxService)
    const fileRef = data.kind === 'file' ? data.fileRef : undefined
    const isFile = fileRef !== undefined && data.messageId !== undefined
    await db.transaction(async (trx) => {
      // K051 FIL-20/R4/R6: file updates enqueue the cpu extraction
      // leg immediately (summary lands on the message row via the
      // background leg); the turn dispatch keeps the normal burst
      // debounce — the run loop waits (bounded) for attachment
      // readiness instead of a fixed dispatch delay.
      if (isFile && fileRef) {
        await outbox.add(
          data.userId,
          CHAT_ATTACHMENT_EXTRACT_JOB_NAME,
          {
            userId: data.userId,
            messageId: data.messageId as string,
            fileId: fileRef.fileId,
            ...(fileRef.fileName ? { fileName: fileRef.fileName } : {}),
            ...(fileRef.mimeType ? { mimeType: fileRef.mimeType } : {}),
            ...(fileRef.fileSize !== undefined ? { fileSize: fileRef.fileSize } : {}),
          },
          trx,
          { attempts: 2, jobId: `chat-extract-${data.messageId}` }
        )
      }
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

    // K051 R6: show typing while the attachment is understood — the
    // bounded readiness wait in the run loop happens behind it.
    if (isFile) {
      try {
        const conversations = await app.container.make(ConversationService)
        const outbound = await app.container.make(OutboundDeliveryService)
        const conversation = await conversations.getConversationForUser(
          data.userId,
          data.conversationId
        )
        if (conversation.channelIdentityId) {
          const identity = await outbound.findOutboundIdentityById(
            data.userId,
            conversation.channelIdentityId
          )
          if (identity) {
            await outbound.sendTyping(identity)
          }
        }
      } catch {
        // Typing is decoration; never fail ingest for it.
      }
    }
  },
})
