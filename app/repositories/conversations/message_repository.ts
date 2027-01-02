import type { DateTime } from 'luxon'
import type { TransactionClientContract } from '@adonisjs/lucid/types/database'
import Message from '#models/message'
import MessageDedupeKey from '#models/message_dedupe_key'

export interface NewMessageRecord {
  userId: string
  conversationId: string
  role: string
  channel: string | null
  externalMessageId: string | null
  inputType: string
  content: string | null
  attachmentSummary: Record<string, unknown> | null
  card?: Record<string, unknown> | null
  replyToMessageId?: string | null
  replyQuote?: string | null
  /** Encrypted steps and thinking (AG-20). */
  work?: string | null
}

/**
 * Composite cursor over the `messages` PK `(id, created_at)`: the page
 * boundary is `(created_at, id)`, so rows sharing one timestamp still
 * paginate stably (uuidv7 ids break the tie).
 */
export interface MessageCursor {
  createdAt: DateTime
  id: string
}

function isUniqueViolation(error: unknown): boolean {
  return typeof error === 'object' && error !== null && 'code' in error && error.code === '23505'
}

/**
 * Messages and their dedupe keys (CH-11, DAC-41). `messages` has no unique
 * on `(channel, external_message_id)` (it is headed for partitioning,
 * DAT-23); exactly-once is enforced by `message_dedupe_keys` instead,
 * written in the same transaction as the message.
 */
export default class MessageRepository {
  /**
   * Replaces one own message's attachment summary (K051 FIL-20: the
   * worker writes the understood summary onto the ingest-time stub).
   * Returns false for foreign/unknown ids.
   */
  async updateAttachmentSummary(
    userId: string,
    messageId: string,
    summary: Record<string, unknown>,
    trx?: TransactionClientContract
  ): Promise<boolean> {
    const rows = await Message.query({ client: trx })
      .withScopes((scope) => scope.forUser(userId))
      .where('id', messageId)
      .update({ attachmentSummary: summary })
    return Number(rows[0] ?? 0) === 1
  }

  /**
   * Replaces one own message's card stub (K056 SCH-06): accepting
   * or dismissing a suggestion rewrites the card's status in place
   * so the same tap can never create twice and a dismissal is
   * remembered. Returns false for foreign/unknown ids.
   */
  async updateCard(
    userId: string,
    messageId: string,
    card: Record<string, unknown>,
    trx?: TransactionClientContract
  ): Promise<boolean> {
    const rows = await Message.query({ client: trx })
      .withScopes((scope) => scope.forUser(userId))
      .where('id', messageId)
      .update({ card })
    return Number(rows[0] ?? 0) === 1
  }

  /**
   * Conditional card replacement (K056-R3): the new card lands only
   * while the stored card still carries `expectedStatus`
   * (`card->>'status' = ?`) — the claim-first stamp that makes a
   * double-tap (web + channel, or two rapid taps) create exactly
   * once. Returns false when the claim was lost.
   */
  async updateCardWhereStatus(
    userId: string,
    messageId: string,
    expectedStatus: string,
    card: Record<string, unknown>,
    trx?: TransactionClientContract
  ): Promise<boolean> {
    const rows = await Message.query({ client: trx })
      .withScopes((scope) => scope.forUser(userId))
      .where('id', messageId)
      .whereRaw(`card->>'status' = ?`, [expectedStatus])
      .update({ card })
    return Number(rows[0] ?? 0) === 1
  }

  /**
   * Recent suggestion-card messages of one own conversation (K056
   * SCH-06): the dismissal memory — a dismissed draft hash in this
   * conversation suppresses re-emitting the same suggestion.
   */
  findSuggestionCardsForConversation(
    userId: string,
    conversationId: string,
    limit = 50,
    trx?: TransactionClientContract
  ): Promise<Message[]> {
    return Message.query({ client: trx })
      .withScopes((scope) => scope.forUser(userId))
      .where('conversationId', conversationId)
      .whereRaw(`card->>'type' = 'suggestion'`)
      .orderBy('created_at', 'desc')
      .limit(limit)
  }

  createMessage(record: NewMessageRecord, trx: TransactionClientContract): Promise<Message> {
    return Message.create(
      {
        userId: record.userId,
        conversationId: record.conversationId,
        role: record.role,
        channel: record.channel,
        externalMessageId: record.externalMessageId,
        inputType: record.inputType,
        content: record.content,
        attachmentSummary: record.attachmentSummary,
        card: record.card ?? null,
        replyToMessageId: record.replyToMessageId ?? null,
        replyQuote: record.replyQuote ?? null,
        work: record.work ?? null,
      },
      { client: trx }
    )
  }

  /** Looks up one message by its channel message ID, strictly user-scoped (K083, T102). */
  findByExternalId(
    userId: string,
    channel: string,
    externalMessageId: string,
    trx?: TransactionClientContract
  ): Promise<Message | null> {
    return Message.query({ client: trx })
      .withScopes((scope) => scope.forUser(userId))
      .where('channel', channel)
      .where('externalMessageId', externalMessageId)
      .first()
  }

  /** Stores the channel message ID on an outbound assistant message, user-scoped (K083, CH-08). */
  async setExternalMessageId(
    userId: string,
    messageId: string,
    createdAt: DateTime,
    externalMessageId: string,
    channel?: string,
    trx?: TransactionClientContract
  ): Promise<boolean> {
    const patch: Record<string, unknown> = { externalMessageId }
    if (channel !== undefined) {
      patch.channel = channel
    }
    const rows = await Message.query({ client: trx })
      .withScopes((scope) => scope.forUser(userId))
      .where('id', messageId)
      .where('createdAt', createdAt.toJSDate())
      .update(patch)
    return Number(rows[0] ?? 0) === 1
  }

  /** Batch-loads messages by IDs for quote rendering, strictly user-scoped (K083, T204). */
  findManyByIds(
    userId: string,
    ids: readonly string[],
    trx?: TransactionClientContract
  ): Promise<Message[]> {
    if (ids.length === 0) {
      return Promise.resolve([])
    }
    return Message.query({ client: trx })
      .withScopes((scope) => scope.forUser(userId))
      .whereIn('id', [...ids])
      .exec()
  }

  /**
   * One chronological page ending just before `before` (the newest
   * `limit` rows strictly older than the cursor, returned oldest-first).
   * Served by `messages_conversation_created_idx`; the `(created_at, id)`
   * comparison keeps the boundary stable when several rows share one
   * timestamp. Card stubs are returned as stored, unresolved (K042).
   */
  async findHistoryPage(
    userId: string,
    conversationId: string,
    before: MessageCursor | null,
    limit: number,
    trx?: TransactionClientContract
  ): Promise<Message[]> {
    const query = Message.query({ client: trx })
      .withScopes((s) => s.forUser(userId))
      .where('conversationId', conversationId)
    if (before) {
      const at = before.createdAt.toJSDate()
      query.where((group) => {
        group.where('createdAt', '<', at).orWhere((tie) => {
          tie.where('createdAt', at).where('id', '<', before.id)
        })
      })
    }
    const rows = await query.orderBy('createdAt', 'desc').orderBy('id', 'desc').limit(limit)
    return rows.reverse()
  }

  /** Every message of one conversation, oldest first (K046 preview). */
  findAllForConversation(
    userId: string,
    conversationId: string,
    trx?: TransactionClientContract
  ): Promise<Message[]> {
    return Message.query({ client: trx })
      .withScopes((s) => s.forUser(userId))
      .where('conversationId', conversationId)
      .orderBy('createdAt', 'asc')
      .orderBy('id', 'asc')
      .exec()
  }

  /** Id + conversation of every message the user owns (K046 everything scope). */
  findIdsForUser(
    userId: string,
    trx?: TransactionClientContract
  ): Promise<Array<{ id: string; conversationId: string }>> {
    return Message.query({ client: trx })
      .withScopes((s) => s.forUser(userId))
      .select('id', 'conversationId')
      .orderBy('createdAt', 'asc')
      .orderBy('id', 'asc')
  }

  /**
   * One chunk of message ids older than the retention window
   * (K046/PRV-07): the cutoff is computed by the DATABASE clock
   * (`now() - retention days`), never the app clock, so a skewed app
   * server cannot purge early or late.
   */
  async findOldMessageIdsForUser(
    userId: string,
    retentionDays: number,
    limit: number,
    trx?: TransactionClientContract
  ): Promise<Array<{ id: string; conversationId: string }>> {
    return Message.query({ client: trx })
      .withScopes((s) => s.forUser(userId))
      .select('id', 'conversationId')
      .whereRaw('created_at < now() - make_interval(days => ?)', [retentionDays])
      .orderBy('createdAt', 'asc')
      .orderBy('id', 'asc')
      .limit(limit)
  }

  /** Bulk-delete messages inside the caller's transaction (K046). */
  async deleteByIdsForUser(
    userId: string,
    ids: string[],
    trx: TransactionClientContract
  ): Promise<number> {
    if (ids.length === 0) {
      return 0
    }
    const [deleted] = await Message.query({ client: trx })
      .withScopes((s) => s.forUser(userId))
      .whereIn('id', ids)
      .delete()
    return deleted
  }

  /** Dedupe keys pointing at the given messages (same-tx rule, database.md §3). */
  async deleteDedupeByMessageIdsForUser(
    userId: string,
    messageIds: string[],
    trx: TransactionClientContract
  ): Promise<number> {
    if (messageIds.length === 0) {
      return 0
    }
    const [deleted] = await MessageDedupeKey.query({ client: trx })
      .withScopes((s) => s.forUser(userId))
      .whereIn('message_id', messageIds)
      .delete()
    return deleted
  }

  /** Dedupe keys of the given conversations (conversation erasure/temporary purge). */
  async deleteDedupeByConversationIdsForUser(
    userId: string,
    conversationIds: string[],
    trx: TransactionClientContract
  ): Promise<number> {
    if (conversationIds.length === 0) {
      return 0
    }
    const [deleted] = await MessageDedupeKey.query({ client: trx })
      .withScopes((s) => s.forUser(userId))
      .whereIn('conversationId', conversationIds)
      .delete()
    return deleted
  }

  async countDedupeKeysForUser(userId: string, trx?: TransactionClientContract): Promise<number> {
    const [row] = await MessageDedupeKey.query({ client: trx })
      .withScopes((s) => s.forUser(userId))
      .count('* as total')
    return Number(row?.$extras?.total ?? 0)
  }

  async deleteAllDedupeKeysForUser(
    userId: string,
    trx: TransactionClientContract
  ): Promise<number> {
    const [deleted] = await MessageDedupeKey.query({ client: trx })
      .withScopes((s) => s.forUser(userId))
      .delete()
    return deleted
  }

  /** One message by id, scoped to its owner (IAM-12). */
  findByIdForUser(
    userId: string,
    id: string,
    trx?: TransactionClientContract
  ): Promise<Message | null> {
    return Message.query({ client: trx })
      .withScopes((scope) => scope.forUser(userId))
      .where('id', id)
      .first()
  }

  /**
   * The newest message per conversation in ONE query (K042 list
   * previews; R3/R5): Postgres `DISTINCT ON (conversation_id)` over a
   * `whereIn`, newest `(created_at, id)` first — the same tiebreak as
   * `findHistoryPage`. `filter` narrows the candidate rows before the
   * distinct-on pick: `'content'` skips card-only messages so a list
   * preview shows the latest text (R5), `'channel'` finds the latest
   * message carrying a stored channel (unlinked fallback, R4).
   */
  async findLatestByConversations(
    userId: string,
    conversationIds: readonly string[],
    filter?: 'content' | 'channel',
    trx?: TransactionClientContract
  ): Promise<Message[]> {
    if (conversationIds.length === 0) {
      return []
    }
    const query = Message.query({ client: trx })
      .withScopes((scope) => scope.forUser(userId))
      .whereIn('conversationId', [...conversationIds])
    if (filter === 'content') {
      query.whereNotNull('content').where('content', '<>', '')
    }
    if (filter === 'channel') {
      query.whereNotNull('channel')
    }
    return query
      .distinctOn('conversation_id')
      .orderBy('conversationId', 'asc')
      .orderBy('createdAt', 'desc')
      .orderBy('id', 'desc')
  }

  /** The newest message of one role in a conversation, if any. */
  async findLatestByRole(
    userId: string,
    conversationId: string,
    role: string,
    trx?: TransactionClientContract
  ): Promise<Message | null> {
    const rows = await Message.query({ client: trx })
      .withScopes((scope) => scope.forUser(userId))
      .where('conversationId', conversationId)
      .where('role', role)
      .orderBy('createdAt', 'desc')
      .orderBy('id', 'desc')
      .limit(1)
    return rows[0] ?? null
  }

  /**
   * Messages strictly after `cursor` in `(created_at, id)` order,
   * oldest first (the run loop's pending-turn slice, K039): everything
   * after the watermark message, whatever its role.
   */
  async findAfterCursor(
    userId: string,
    conversationId: string,
    cursor: MessageCursor | null,
    limit: number,
    trx?: TransactionClientContract
  ): Promise<Message[]> {
    const query = Message.query({ client: trx })
      .withScopes((scope) => scope.forUser(userId))
      .where('conversationId', conversationId)
    if (cursor) {
      const at = cursor.createdAt.toJSDate()
      query.where((group) => {
        group.where('createdAt', '>', at).orWhere((tie) => {
          tie.where('createdAt', at).where('id', '>', cursor.id)
        })
      })
    }
    return query.orderBy('createdAt', 'asc').orderBy('id', 'asc').limit(limit)
  }

  /**
   * Cross-conversation context for the run loop (OVR-12 single memory):
   * the newest `limit` messages across the user's non-temporary
   * conversations in chronological order. `temporary` conversations are
   * always excluded (PRV-03); a temporary chat's own messages are read
   * via `findHistoryPage` instead. Served by `messages_user_created_idx`
   * plus the conversations PK join for the kind filter.
   */
  async findContextMessages(
    userId: string,
    limit: number,
    trx?: TransactionClientContract
  ): Promise<Message[]> {
    // Qualified column (not the `forUser` scope): after the join an
    // unqualified `user_id` would be ambiguous between the two tables.
    const rows = await Message.query({ client: trx })
      .select('messages.*')
      .join('conversations', 'messages.conversation_id', 'conversations.id')
      .where('messages.user_id', userId)
      .where('conversations.kind', '!=', 'temporary')
      .orderBy('messages.created_at', 'desc')
      .orderBy('messages.id', 'desc')
      .limit(limit)
    return rows.reverse()
  }

  /** The stored message behind a dedupe key, strictly user-scoped (T109 API-33). */
  async findByDedupeKey(
    userId: string,
    key: { channel: string; externalChatId: string; externalMessageId: string },
    trx?: TransactionClientContract
  ): Promise<Message | null> {
    const claimed = await MessageDedupeKey.query({ client: trx })
      .withScopes((scope) => scope.forUser(userId))
      .where(key)
      .first()
    return claimed?.messageId ? this.findByIdForUser(userId, claimed.messageId, trx) : null
  }

  /**
   * Insert the dedupe key for one inbound update. The insert runs in a
   * savepoint so a replay (PK conflict, DAC-41) reports `false` without
   * aborting the caller's transaction; the caller decides whether to roll
   * back (the ingest service does, so a replay writes zero rows).
   */
  async insertDedupeKey(
    record: {
      channel: string
      externalChatId: string
      externalMessageId: string
      userId: string
      conversationId: string
      messageId: string | null
    },
    trx: TransactionClientContract
  ): Promise<boolean> {
    try {
      await trx.transaction(async (savepoint) => {
        await MessageDedupeKey.create(
          {
            channel: record.channel,
            externalChatId: record.externalChatId,
            externalMessageId: record.externalMessageId,
            userId: record.userId,
            conversationId: record.conversationId,
            messageId: record.messageId,
          },
          { client: savepoint }
        )
      })
      return true
    } catch (error) {
      if (isUniqueViolation(error)) {
        return false
      }
      throw error
    }
  }
}
