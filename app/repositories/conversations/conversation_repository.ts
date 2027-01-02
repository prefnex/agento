import type { DateTime } from 'luxon'
import type { TransactionClientContract } from '@adonisjs/lucid/types/database'
import type { ThinkingLevel } from '#contracts/ai_gateway'
import Conversation from '#models/conversation'

function isUniqueViolation(error: unknown): boolean {
  return typeof error === 'object' && error !== null && 'code' in error && error.code === '23505'
}

export type ConversationKind = 'main' | 'side' | 'channel' | 'temporary'

export const CONVERSATION_KINDS: readonly ConversationKind[] = [
  'main',
  'side',
  'channel',
  'temporary',
]

export interface NewConversationRecord {
  kind: ConversationKind
  channelIdentityId?: string | null
  title?: string | null
}

/**
 * Conversation rows (PRV-07: one `channel` conversation per channel
 * identity, enforced by the partial unique index in the migration).
 */
export default class ConversationRepository {
  findMainByUser(userId: string, trx?: TransactionClientContract): Promise<Conversation | null> {
    return Conversation.query(trx ? { client: trx } : undefined)
      .withScopes((s) => s.forUser(userId))
      .where('kind', 'main')
      .first()
  }

  /**
   * Resolve-or-create the user's one main conversation (PRV-07 partial
   * unique on `user_id` for kind `main`). Same savepoint race handling as
   * the channel path below: a concurrent first use that created the row
   * first falls back to selecting it instead of aborting the caller.
   */
  async resolveOrCreateMain(userId: string, trx: TransactionClientContract): Promise<Conversation> {
    const existing = await this.findMainByUser(userId, trx)
    if (existing) {
      return existing
    }

    try {
      return await trx.transaction(async (savepoint) => {
        return Conversation.create(
          { userId, kind: 'main', channelIdentityId: null, title: null, lastMessageAt: null },
          { client: savepoint }
        )
      })
    } catch (error) {
      if (!isUniqueViolation(error)) {
        throw error
      }
      const raced = await this.findMainByUser(userId, trx)
      if (!raced) {
        throw error
      }
      return raced
    }
  }

  findByIdForUser(
    userId: string,
    conversationId: string,
    trx?: TransactionClientContract
  ): Promise<Conversation | null> {
    return Conversation.query(trx ? { client: trx } : undefined)
      .withScopes((s) => s.forUser(userId))
      .where('id', conversationId)
      .first()
  }

  /**
   * The user's conversations for listing (K042): main first, then by
   * recent activity (`last_message_at`, falling back to creation time),
   * newest first.
   */
  listForUser(
    userId: string,
    kinds?: readonly ConversationKind[],
    trx?: TransactionClientContract
  ): Promise<Conversation[]> {
    const query = Conversation.query(trx ? { client: trx } : undefined)
      .withScopes((s) => s.forUser(userId))
      .orderByRaw("CASE WHEN kind = 'main' THEN 0 ELSE 1 END")
      .orderByRaw('COALESCE(last_message_at, created_at) DESC')
      .orderBy('createdAt', 'desc')
      .orderBy('id', 'asc')
    if (kinds && kinds.length > 0) {
      query.whereIn('kind', [...kinds])
    }
    return query
  }

  createConversation(
    userId: string,
    record: NewConversationRecord,
    trx?: TransactionClientContract
  ): Promise<Conversation> {
    return Conversation.create(
      {
        userId,
        kind: record.kind,
        channelIdentityId: record.channelIdentityId ?? null,
        title: record.title ?? null,
        lastMessageAt: null,
      },
      { client: trx }
    )
  }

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

  /** Bulk-delete conversations inside the caller's transaction (K046). */
  async deleteByIdsForUser(
    userId: string,
    ids: string[],
    trx: TransactionClientContract
  ): Promise<number> {
    if (ids.length === 0) {
      return 0
    }
    const [deleted] = await Conversation.query({ client: trx })
      .withScopes((s) => s.forUser(userId))
      .whereIn('id', ids)
      .delete()
    return deleted
  }

  /**
   * Temporary conversations idle since before `idleBefore` (K046
   * sweeper, PRV-03): last activity is `last_message_at`, falling back
   * to creation for a chat that never got a message.
   */
  findAbandonedTemporary(trx?: TransactionClientContract): Promise<Conversation[]> {
    return Conversation.query(trx ? { client: trx } : undefined)
      .where('kind', 'temporary')
      .whereRaw(`COALESCE(last_message_at, created_at) < now() - interval '24 hours'`)
      .orderBy('createdAt', 'asc')
      .orderBy('id', 'asc')
  }

  /** P005 ACC-54. Returns false when the user has no such chat to write in. */
  async setThinkingLevel(
    userId: string,
    conversationId: string,
    thinkingLevel: ThinkingLevel
  ): Promise<boolean> {
    const rows = await Conversation.query()
      .withScopes((s) => s.forUser(userId))
      .where('id', conversationId)
      .whereIn('kind', ['main', 'side'])
      .update({ thinkingLevel })
    return Number(rows[0] ?? 0) === 1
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
