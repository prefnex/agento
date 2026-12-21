import type { DateTime } from 'luxon'
import type { TransactionClientContract } from '@adonisjs/lucid/types/database'
import MessageReaction, { type ReactionActor } from '#models/message_reaction'

export type ReactionInput =
  | { emoji: string; customEmojiId?: null; fallback?: string }
  | { emoji?: null; customEmojiId: string; fallback: string }

/**
 * Per-message reactions (K084/K085, T204): every read and write is
 * scoped by `user_id` so reactions never cross account boundaries.
 */
export default class MessageReactionRepository {
  /**
   * Replaces the full reaction set for one `(message, actor)` pair
   * inside the caller's transaction. Passing an empty array clears
   * all reactions by that actor on the message.
   */
  async replaceForActor(
    userId: string,
    conversationId: string,
    messageId: string,
    messageCreatedAt: DateTime,
    channel: string,
    actor: ReactionActor,
    reactions: readonly ReactionInput[],
    trx: TransactionClientContract
  ): Promise<void> {
    await MessageReaction.query({ client: trx })
      .withScopes((s) => s.forUser(userId))
      .where('messageId', messageId)
      .where('actor', actor)
      .delete()

    const seen = new Set<string>()
    for (const item of reactions) {
      const key = item.emoji ?? item.customEmojiId ?? ''
      if (!key || seen.has(key)) {
        continue
      }
      seen.add(key)
      await MessageReaction.create(
        {
          userId,
          conversationId,
          messageId,
          messageCreatedAt,
          channel,
          actor,
          emoji: item.emoji ?? null,
          customEmojiId: item.customEmojiId ?? null,
          fallback: item.fallback ?? item.emoji ?? '✨',
        },
        { client: trx }
      )
    }
  }

  /** Lists all reactions for a batch of message IDs, user-scoped. */
  listForMessages(
    userId: string,
    messageIds: readonly string[],
    trx?: TransactionClientContract
  ): Promise<MessageReaction[]> {
    if (messageIds.length === 0) {
      return Promise.resolve([])
    }
    return MessageReaction.query({ client: trx })
      .withScopes((s) => s.forUser(userId))
      .whereIn('messageId', [...messageIds])
      .orderBy('createdAt', 'asc')
      .exec()
  }

  /** Removes reactions for a batch of message IDs in the same transaction. */
  async deleteByMessageIdsForUser(
    userId: string,
    messageIds: readonly string[],
    trx: TransactionClientContract
  ): Promise<number> {
    if (messageIds.length === 0) {
      return 0
    }
    const [deleted] = await MessageReaction.query({ client: trx })
      .withScopes((s) => s.forUser(userId))
      .whereIn('messageId', [...messageIds])
      .delete()
    return deleted
  }
}
