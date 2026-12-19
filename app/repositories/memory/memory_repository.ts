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
