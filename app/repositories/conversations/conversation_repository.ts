import type { DateTime } from 'luxon'
import type { TransactionClientContract } from '@adonisjs/lucid/types/database'
import Conversation from '#models/conversation'

function isUniqueViolation(error: unknown): boolean {
  return typeof error === 'object' && error !== null && 'code' in error && error.code === '23505'
}

/**
 * Conversation rows (PRV-07: one `channel` conversation per channel
 * identity, enforced by the partial unique index in the migration).
 */
export default class ConversationRepository {
  findChannelConversation(
    userId: string,
    channelIdentityId: string,
    trx?: TransactionClientContract
  ): Promise<Conversation | null> {
    return Conversation.query(trx ? { client: trx } : undefined)
      .withScopes((s) => s.forUser(userId))
      .where('kind', 'channel')
      .where('channelIdentityId', channelIdentityId)
      .first()
  }

  /**
   * Resolve-or-create the identity's channel conversation. The insert runs
   * in a savepoint so a concurrent ingest that created the row first
   * (unique violation on the partial index) falls back to selecting that
   * row instead of aborting the outer transaction.
   */
  async resolveOrCreateChannelConversation(
    userId: string,
    channelIdentityId: string,
    trx: TransactionClientContract
  ): Promise<Conversation> {
    const existing = await this.findChannelConversation(userId, channelIdentityId, trx)
    if (existing) {
      return existing
    }

    try {
      return await trx.transaction(async (savepoint) => {
        return Conversation.create(
          { userId, kind: 'channel', channelIdentityId, title: null, lastMessageAt: null },
          { client: savepoint }
        )
      })
    } catch (error) {
      if (!isUniqueViolation(error)) {
        throw error
      }
      const raced = await this.findChannelConversation(userId, channelIdentityId, trx)
      if (!raced) {
        throw error
      }
      return raced
    }
  }

  async touchLastMessageAt(
    conversationId: string,
    at: DateTime,
    trx: TransactionClientContract
  ): Promise<void> {
    await Conversation.query({ client: trx }).where('id', conversationId).update({
      lastMessageAt: at.toJSDate(),
    })
  }
}
