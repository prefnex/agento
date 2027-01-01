import type { TransactionClientContract } from '@adonisjs/lucid/types/database'
import { type DateTime } from 'luxon'
import Memory, { type MemorySource, type MemoryType } from '#models/memory'

export interface CreateMemoryData {
  userId: string
  type: MemoryType
  content: string
  sensitive: boolean
  source: MemorySource
  sourceMessageId: string | null
  sourceConnectionId: string | null
  /** Null = pending sensitive save (K044); recall/saved lists exclude it. */
  confirmedAt: DateTime | null
}

export interface ListMemoriesOptions {
  type?: MemoryType | null
  search?: string | null
}

/**
 * Owns every `memories` query (T204). Every read/write is scoped by the
 * mandatory `userId` via the model's `forUser` scope (IAM-12): a caller
 * can never reach another user's memories, and foreign ids read as
 * missing. Saved lists only ever see confirmed rows — pending sensitive
 * saves (confirmed_at null) belong to the K044 confirmation flow.
 */
export default class MemoryRepository {
  create(data: CreateMemoryData, trx?: TransactionClientContract): Promise<Memory> {
    return Memory.create(
      {
        userId: data.userId,
        type: data.type,
        content: data.content,
        sensitive: data.sensitive,
        source: data.source,
        sourceMessageId: data.sourceMessageId,
        sourceConnectionId: data.sourceConnectionId,
        confirmedAt: data.confirmedAt,
      },
      { client: trx }
    )
  }

  findForUser(userId: string, id: string, trx?: TransactionClientContract): Promise<Memory | null> {
    return Memory.query({ client: trx })
      .withScopes((scope) => scope.forUser(userId))
      .where('id', id)
      .first()
  }

  /** Confirmed memories by id, owner-scoped (recall result hydration). */
  findConfirmedForUser(
    userId: string,
    ids: string[],
    trx?: TransactionClientContract
  ): Promise<Memory[]> {
    if (ids.length === 0) {
      return Promise.resolve([])
    }
    return Memory.query({ client: trx })
      .withScopes((scope) => scope.forUser(userId))
      .whereIn('id', ids)
      .whereNotNull('confirmed_at')
      .exec()
  }

  listNewestConfirmedForUser(
    userId: string,
    limit: number,
    trx?: TransactionClientContract
  ): Promise<Memory[]> {
    return Memory.query({ client: trx })
      .withScopes((scope) => scope.forUser(userId))
      .whereNotNull('confirmed_at')
      .orderBy('created_at', 'desc')
      .orderBy('id', 'desc')
      .limit(limit)
      .exec()
  }

  /**
   * The dashboard saved list (MEM-05): newest first, optionally one
   * MEM-03 type and/or a text search. Search matches the keyword index
   * (tsvector, 'simple') or a case-insensitive substring, so partial
   * words typed in either language still find their memory.
   */
  listForUser(
    userId: string,
    options: ListMemoriesOptions = {},
    trx?: TransactionClientContract
  ): Promise<Memory[]> {
    const query = Memory.query({ client: trx })
      .withScopes((scope) => scope.forUser(userId))
      .whereNotNull('confirmed_at')
      .orderBy('created_at', 'desc')
    if (options.type) {
      query.where('type', options.type)
    }
    const search = options.search?.trim()
    if (search) {
      query.where((builder) => {
        builder
          .whereRaw("content_tsv @@ plainto_tsquery('simple', ?)", [search])
          .orWhereILike('content', `%${search}%`)
      })
    }
    return query.exec()
  }

  /**
   * One id-cursor chunk of the user's memories that still need an
   * embedding under `candidateModel` (K061): the embedding row is
   * missing or carries a different model. Pending (unconfirmed)
   * memories are included — freshness is the re-embed job's concern,
   * recall visibility is K044's. Ordered by id so the caller can walk
   * the user's memories with a stable cursor.
   */
  listNeedingEmbeddingForUser(
    userId: string,
    candidateModel: string,
    options: { afterId?: string | null; limit: number },
    trx?: TransactionClientContract
  ): Promise<Memory[]> {
    const query = Memory.query({ client: trx })
      .withScopes((scope) => scope.forUser(userId))
      .whereNotIn('id', (subquery) => {
        subquery
          .from('memory_embeddings')
          .select('memory_id')
          .where('user_id', userId)
          .where('model', candidateModel)
      })
      .orderBy('id', 'asc')
      .limit(options.limit)
    if (options.afterId) {
      query.where('id', '>', options.afterId)
    }
    return query.exec()
  }

  /**
   * Every memory of the owner, confirmed or pending (K044): the save
   * policy's content-hash dedupe must see pending rows too, or a
   * re-extraction of the same sensitive fact would stack duplicates
   * behind the confirmation ask.
   */
  listEveryForUser(userId: string, trx?: TransactionClientContract): Promise<Memory[]> {
    return Memory.query({ client: trx })
      .withScopes((scope) => scope.forUser(userId))
      .orderBy('created_at', 'asc')
      .exec()
  }

  /**
   * Pending sensitive saves awaiting confirmation (MEM-04, K044):
   * `confirmed_at` null rows, oldest first — the chat-text path
   * confirms/dismisses the EARLIEST pending of the origin chat.
   */
  listPendingForUser(userId: string, trx?: TransactionClientContract): Promise<Memory[]> {
    return Memory.query({ client: trx })
      .withScopes((scope) => scope.forUser(userId))
      .whereNull('confirmed_at')
      .orderBy('created_at', 'asc')
      .orderBy('id', 'asc')
      .exec()
  }

  /**
   * Confirm a pending row (MEM-04): ONE conditional UPDATE
   * (SET confirmed_at WHERE id AND user_id AND confirmed_at IS NULL,
   * K044-R4 — the `transitionTask` house pattern): rows-affected is
   * the transition itself, so racing confirm/confirm or
   * confirm/dismiss pairs resolve to exactly one winner with no
   * read-then-write window (DAC-33). Returns the row only when this
   * call performed the transition; null means already confirmed,
   * already dismissed, or foreign — the service reads first to tell
   * existence apart and re-reads for the idempotent report.
   */
  async confirmPendingForUser(
    userId: string,
    id: string,
    confirmedAt: DateTime,
    trx?: TransactionClientContract
  ): Promise<Memory | null> {
    const [updated] = await Memory.query({ client: trx })
      .withScopes((scope) => scope.forUser(userId))
      .where('id', id)
      .whereNull('confirmed_at')
      .update({ confirmedAt })
    if (updated === 0) {
      return null
    }
    return this.findForUser(userId, id, trx)
  }

  /**
   * Dismiss a pending row (MEM-04, K044-R4): ONE conditional DELETE
   * with the same predicate (still pending). Rows-affected reports
   * whether this call performed the dismissal, so the service only
   * writes its activity entry for the winning press. The embedding
   * row cascades with the memory (FK).
   */
  async deletePendingForUser(
    userId: string,
    id: string,
    trx?: TransactionClientContract
  ): Promise<boolean> {
    const [deleted] = await Memory.query({ client: trx })
      .withScopes((scope) => scope.forUser(userId))
      .where('id', id)
      .whereNull('confirmed_at')
      .delete()
    return deleted > 0
  }

  /**
   * Every memory (confirmed or pending) learned from one of the given
   * source messages (K046 derived set, FGT-05): erasing a message
   * erases what was learned from it. Owner-scoped; empty in, empty out.
   */
  findBySourceMessageIdsForUser(
    userId: string,
    sourceMessageIds: string[],
    trx?: TransactionClientContract
  ): Promise<Memory[]> {
    if (sourceMessageIds.length === 0) {
      return Promise.resolve([])
    }
    return Memory.query({ client: trx })
      .withScopes((scope) => scope.forUser(userId))
      .whereIn('source_message_id', sourceMessageIds)
      .orderBy('created_at', 'asc')
      .orderBy('id', 'asc')
      .exec()
  }

  /**
   * Every memory learned from one connection (K062, INT-22): the
   * disconnect dialog's optional erase set. Owner-scoped; confirmed
   * and pending rows alike — provided memory is provided memory.
   */
  findBySourceConnectionForUser(
    userId: string,
    sourceConnectionId: string,
    trx?: TransactionClientContract
  ): Promise<Memory[]> {
    return Memory.query({ client: trx })
      .withScopes((scope) => scope.forUser(userId))
      .where('source_connection_id', sourceConnectionId)
      .orderBy('created_at', 'asc')
      .orderBy('id', 'asc')
      .exec()
  }

  /**
   * Bulk delete inside the caller's transaction (K046 erasure): the
   * embeddings cascade with their memories in the same transaction
   * (VEC-06). Returns the rows deleted; foreign ids simply miss.
   */
  async deleteManyForUser(
    userId: string,
    ids: string[],
    trx: TransactionClientContract
  ): Promise<number> {
    if (ids.length === 0) {
      return 0
    }
    const [deleted] = await Memory.query({ client: trx })
      .withScopes((scope) => scope.forUser(userId))
      .whereIn('id', ids)
      .delete()
    return deleted
  }

  /** In-place correction (MEM-06): the old text is replaced, never kept. */
  async updateContent(
    userId: string,
    id: string,
    content: string,
    trx?: TransactionClientContract
  ): Promise<Memory | null> {
    const memory = await this.findForUser(userId, id, trx)
    if (!memory) {
      return null
    }
    memory.content = content
    if (trx) {
      memory.useTransaction(trx)
    }
    await memory.save()
    return memory
  }

  async deleteForUser(
    userId: string,
    id: string,
    trx?: TransactionClientContract
  ): Promise<boolean> {
    const memory = await this.findForUser(userId, id, trx)
    if (!memory) {
      return false
    }
    if (trx) {
      memory.useTransaction(trx)
    }
    await memory.delete()
    return true
  }
}
