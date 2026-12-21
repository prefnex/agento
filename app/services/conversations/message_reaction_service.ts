import { inject } from '@adonisjs/core'
import db from '@adonisjs/lucid/services/db'
import { ChannelSender, matchAllowedEmoji } from '#contracts/channel_sender'
import MessageRepository from '#repositories/conversations/message_repository'
import MessageReactionRepository from '#repositories/conversations/message_reaction_repository'
import OutboundDeliveryService, {
  type OutboundIdentity,
} from '#services/channels/outbound_delivery_service'
import type { Actor } from '#services/actor'

export type ReactAsAssistantOutcome = 'reacted' | 'not_allowed' | 'not_found'

/**
 * Assistant reactions (K085 / OVR-53, OVR-54): validates ownership,
 * enforces the current channel's allowed emoji list, stores at most one
 * assistant reaction per message (replacing any previous one), and
 * mirrors it to the channel through the outbound queue (CH-15): the
 * stored reaction and the outbox row commit together, and the queue job
 * applies the per-chat pacing and honors `retry_after` like any send.
 * Lives in the conversations module, which owns messages and their
 * reactions (ARC-31); channel delivery goes through the channels service.
 */
@inject()
export default class MessageReactionService {
  constructor(
    private messages: MessageRepository,
    private reactions: MessageReactionRepository,
    private outbound: OutboundDeliveryService,
    private sender: ChannelSender
  ) {}

  allowedReactions(): readonly string[] {
    return this.sender.allowedReactions()
  }

  supportsChannelReactions(): boolean {
    return (
      typeof this.sender.setReaction === 'function' && this.sender.allowedReactions().length > 0
    )
  }

  async reactAsAssistant(
    actor: Actor,
    conversationId: string,
    messageId: string | null,
    emoji: string
  ): Promise<{ outcome: ReactAsAssistantOutcome }> {
    const matched = matchAllowedEmoji(this.sender.allowedReactions(), emoji)
    if (!matched) {
      return { outcome: 'not_allowed' }
    }

    // No explicit target: the user's newest message in this
    // conversation — the one the assistant is answering (K085).
    const message = messageId
      ? await this.messages.findByIdForUser(actor.userId, messageId)
      : await this.messages.findLatestByRole(actor.userId, conversationId, 'user')
    if (!message || message.conversationId !== conversationId || message.role !== 'user') {
      return { outcome: 'not_found' }
    }

    // The channel copy goes only where the message came from and the
    // channel supports bot reactions; a web message is stored only.
    let identity: OutboundIdentity | null = null
    if (this.sender.setReaction && message.channel && message.externalMessageId) {
      const identities = await this.outbound.listOutboundIdentitiesForUser(actor.userId)
      identity = identities.find((candidate) => candidate.channel === message.channel) ?? null
    }

    await db.transaction(async (trx) => {
      await this.reactions.replaceForActor(
        actor.userId,
        message.conversationId,
        message.id,
        message.createdAt,
        message.channel ?? 'web',
        'assistant',
        [{ emoji: matched, fallback: matched }],
        trx
      )
      if (identity && message.externalMessageId) {
        await this.outbound.react(identity, message.externalMessageId, matched, { trx })
      }
    })

    return { outcome: 'reacted' }
  }
}
