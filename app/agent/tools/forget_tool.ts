import vine from '@vinejs/vine'
import app from '@adonisjs/core/services/app'
import logger from '@adonisjs/core/services/logger'
import i18nManager from '@adonisjs/i18n/services/main'
import { appUrl } from '#config/app'
import type { AssistantTool, AssistantToolContext } from '#contracts/assistant_tool'
import ErasureService, { type ErasurePreviewWithRequest } from '#services/privacy/erasure_service'
import ConversationService from '#services/conversations/conversation_service'
import OutboundDeliveryService from '#services/channels/outbound_delivery_service'
import UserRecipientService from '#services/account/user_recipient_service'
import InvalidErasureRequestException from '#exceptions/privacy/invalid_erasure_request_exception'
import ErasureNotFoundException from '#exceptions/privacy/erasure_not_found_exception'

export interface ForgetToolDeps {
  erasure: ErasureService
  conversations: ConversationService
  outbound: OutboundDeliveryService
  recipients: UserRecipientService
}

export type ForgetToolDepsResolver = () => Promise<ForgetToolDeps>

/** Production deps resolved lazily from the container at call time. */
export async function resolveForgetToolDepsFromContainer(): Promise<ForgetToolDeps> {
  return {
    erasure: await app.container.make(ErasureService),
    conversations: await app.container.make(ConversationService),
    outbound: await app.container.make(OutboundDeliveryService),
    recipients: await app.container.make(UserRecipientService),
  }
}

/**
 * The `forget` assistant tool (K046, FGT-01/02/03): scoped erasure
 * from chat. Classified non-sensitive inline (AG-02) because the
 * FGT-03 preview+confirm is the safeguard, not a P017 approval — the
 * tool itself only ever previews, or erases a single item, and
 * topic/conversation erasures wait for the user's explicit confirm
 * (dashboard card buttons or Telegram inline buttons). Everything
 * scope needs the K019 re-auth window, which a chat turn cannot
 * present — the tool answers honestly and points at the dashboard.
 */
export class ForgetTool implements AssistantTool {
  name = 'forget'
  category = 'memory' as const
  summary = 'Forget a memory, topic, conversation, or file'
  description =
    'Make the assistant forget something (FGT-02): one memory (by memoryId, or by contentMatch text naming the fact), conversation, topic, or file. Topic and conversation only preview and wait for the user to confirm with the card buttons; a single item erases immediately. contentMatch with exactly one strong match erases that item; zero or several matches fall back to a confirm preview.'
  sensitive = false
  execution = 'inline' as const
  parametersSchema = {
    type: 'object',
    properties: {
      scope: { type: 'string', enum: ['item', 'topic', 'conversation', 'file', 'everything'] },
      memoryId: { type: 'string' },
      conversationId: { type: 'string' },
      topicText: { type: 'string' },
      contentMatch: { type: 'string' },
      fileId: { type: 'string' },
    },
    required: ['scope'],
    additionalProperties: false,
  }
  parametersValidator = vine.create({
    scope: vine.enum(['item', 'topic', 'conversation', 'file', 'everything'] as const),
    memoryId: vine.string().trim().uuid().optional(),
    conversationId: vine.string().trim().uuid().optional(),
    topicText: vine.string().trim().minLength(1).maxLength(500).optional(),
    contentMatch: vine.string().trim().minLength(1).maxLength(500).optional(),
    fileId: vine.string().trim().uuid().optional(),
  })

  constructor(private resolveDeps: ForgetToolDepsResolver) {}

  async execute(ctx: AssistantToolContext, args: Record<string, unknown>): Promise<unknown> {
    const { erasure, conversations, outbound, recipients } = await this.resolveDeps()
    const scope = args.scope as 'item' | 'topic' | 'conversation' | 'file' | 'everything'
    const actor = { userId: ctx.userId, via: 'channel' as const }
    const target = {
      memoryId: (args.memoryId as string | undefined) ?? null,
      conversationId:
        (args.conversationId as string | undefined) ??
        (scope === 'conversation' ? ctx.conversationId : null),
      topicText: (args.topicText as string | undefined) ?? null,
      fileId: (args.fileId as string | undefined) ?? null,
    }

    try {
      if (scope === 'everything') {
        // K019 re-auth cannot be presented from a chat turn.
        return { outcome: 'reauth_required', scope }
      }

      let preview: ErasurePreviewWithRequest
      if (scope === 'item' && !target.memoryId && args.contentMatch) {
        // R4: resolve the fact by text. Exactly one strong match
        // erases immediately; zero/multiple fall back to the confirm
        // preview over the same brush instead of an error.
        const candidates = await erasure.findItemCandidatesByText(
          ctx.userId,
          args.contentMatch as string
        )
        if (candidates.length === 1) {
          const result = await erasure.eraseImmediate(actor, 'item', {
            memoryId: candidates[0].id,
          })
          return { outcome: 'erased', scope, counts: result.counts }
        }
        preview = await erasure.createPendingPreview(ctx.userId, 'topic', {
          topicText: args.contentMatch as string,
        })
      } else if (scope === 'item' || scope === 'file') {
        const result = await erasure.eraseImmediate(actor, scope, target)
        if (result.unavailable) {
          return { outcome: 'unavailable', scope, reason: 'vault_unavailable' }
        }
        return { outcome: 'erased', scope, counts: result.counts }
      } else {
        preview = await erasure.createPendingPreview(ctx.userId, scope, target)
      }
      if (preview.unavailable || !preview.deletionRequestId) {
        return { outcome: 'unavailable', scope, reason: 'vault_unavailable' }
      }

      // Host the confirm card on an assistant message (K044 pattern)
      // and mirror it to the channel with inline buttons when the
      // turn runs on a linked channel conversation.
      const recipient = await recipients.findRecipientById(ctx.userId)
      const locale = recipient?.locale ?? 'en'
      const t = (key: string, params?: Record<string, unknown>) =>
        i18nManager.locale(locale).t(key, params)
      let text = t('privacy.tool.previewAsk', {
        memories: preview.counts.memories,
        messages: preview.counts.messages,
        conversations: preview.counts.conversations,
        files: preview.counts.files,
      })
      if (preview.externalActionsNote) {
        text += `\n${t('privacy.tool.externalNote')}`
      }
      await conversations.appendMessage(actor, {
        conversationId: ctx.conversationId,
        role: 'assistant',
        inputType: 'text',
        content: text,
        card: { type: 'forget_confirm', id: preview.deletionRequestId },
      })
      const conversation = await conversations.getConversationForUser(
        ctx.userId,
        ctx.conversationId
      )
      if (conversation.channelIdentityId) {
        const identity = await outbound.findOutboundIdentityById(
          ctx.userId,
          conversation.channelIdentityId
        )
        if (identity) {
          // R1: Telegram ask carries the full preview URL (SO-12).
          const previewUrl = `${(appUrl ?? '').replace(/\/+$/, '')}/privacy/forget/${preview.deletionRequestId}`
          await outbound
            .send(identity, `${text}\n${previewUrl}`, {
              kind: 'notification',
              buttons: [
                {
                  label: t('privacy.tool.confirm'),
                  callbackData: `forget_confirm:yes:${preview.deletionRequestId}`,
                },
                {
                  label: t('privacy.tool.cancel'),
                  callbackData: `forget_confirm:no:${preview.deletionRequestId}`,
                },
              ],
            })
            .catch(() => {
              logger.use('app').warn(
                {
                  userId: ctx.userId,
                  conversationId: ctx.conversationId,
                  reason: 'forget_confirm_send_failed',
                },
                'Forget confirmation could not be sent to the channel; the chat card remains'
              )
            })
        }
      }
      return {
        outcome: 'preview_pending',
        scope,
        deletionRequestId: preview.deletionRequestId,
        counts: preview.counts,
        externalActionsNote: preview.externalActionsNote,
      }
    } catch (error) {
      if (error instanceof ErasureNotFoundException) {
        return { outcome: 'not_found', scope }
      }
      if (error instanceof InvalidErasureRequestException) {
        return { outcome: 'invalid', scope, reason: 'invalid_target' }
      }
      throw error
    }
  }
}
