import type { TransactionClientContract } from '@adonisjs/lucid/types/database'
import { type DateTime } from 'luxon'
import FeedItem from '#models/feed_item'

export interface NewFeedItemRecord {
  userId: string
  title: string
  summary: string
  sourceName: string
  sourceUrl: string
  imageUrl: string | null
  dedupeHash: Buffer
  publishedAt: DateTime | null
  fetchedAt: DateTime
}

/**
 * Feed items (K058, database.md §7.1): summaries only, deduped
 * by `UNIQUE (user_id, dedupe_hash)` over the cleaned URL — a
 * re-fetch of the same link inserts nothing. Retention purge
 * deletes old undiscussed rows; discussed rows are exempt.
 */
export default class FeedItemRepository {
  /**
   * Inserts the candidates not already stored for this user: the
   * stored hashes are read first, then only missing rows are
   * created (the UNIQUE guard stays the backstop for races).
   */
  async createMissing(
    records: NewFeedItemRecord[],
    trx?: TransactionClientContract
  ): Promise<number> {
    if (records.length === 0) {
      return 0
    }
    const userId = records[0].userId
    const existing = await FeedItem.query({ client: trx })
      .withScopes((scope) => scope.forUser(userId))
      .select('dedupe_hash')
    const seen = new Set(
      existing.map((row) =>
        Buffer.isBuffer(row.dedupeHash)
          ? row.dedupeHash.toString('hex')
          : Buffer.from(row.dedupeHash as unknown as Uint8Array).toString('hex')
      )
    )
    let inserted = 0
    for (const record of records) {
      const key = record.dedupeHash.toString('hex')
      if (seen.has(key)) {
        continue
      }
      seen.add(key)
      await FeedItem.create(
        {
          userId: record.userId,
          title: record.title,
          summary: record.summary,
          sourceName: record.sourceName,
          sourceUrl: record.sourceUrl,
          imageUrl: record.imageUrl,
          dedupeHash: record.dedupeHash,
          publishedAt: record.publishedAt,
          fetchedAt: record.fetchedAt,
        },
        { client: trx }
      )
      inserted++
    }
    return inserted
  }

  /** The owner's items, newest first (page order, §7.1/screens §3.15). */
  findForUser(userId: string, limit = 100, trx?: TransactionClientContract): Promise<FeedItem[]> {
    return FeedItem.query({ client: trx })
      .withScopes((scope) => scope.forUser(userId))
      .orderByRaw('published_at DESC NULLS LAST, fetched_at DESC, created_at DESC')
      .limit(limit)
  }

  async findByIdForUser(
    userId: string,
    itemId: string,
    trx?: TransactionClientContract
  ): Promise<FeedItem | null> {
    return (
      (await FeedItem.query({ client: trx })
        .withScopes((scope) => scope.forUser(userId))
        .where('id', itemId)
        .first()) ?? null
    )
  }

  async setDiscussedConversation(
    userId: string,
    itemId: string,
    conversationId: string,
    trx?: TransactionClientContract
  ): Promise<boolean> {
    const [updated] = await FeedItem.query({ client: trx })
      .withScopes((scope) => scope.forUser(userId))
      .where('id', itemId)
      .whereNull('discussed_conversation_id')
      .update({ discussedConversationId: conversationId })
    return updated > 0
  }

  /** Retention sweep (§7.1): undiscussed items fetched before `cutoff`. */
  async deleteExpiredExceptDiscussed(
    cutoff: DateTime,
    limit: number,
    trx?: TransactionClientContract
  ): Promise<number> {
    const stale = await FeedItem.query({ client: trx })
      .where('fetched_at', '<', cutoff.toJSDate())
      .whereNull('discussed_conversation_id')
      .select('id')
      .limit(limit)
    if (stale.length === 0) {
      return 0
    }
    const [deleted] = await FeedItem.query({ client: trx })
      .whereIn(
        'id',
        stale.map((row) => row.id)
      )
      .whereNull('discussed_conversation_id')
      .delete()
    return deleted
  }

  /** Owner-scoped wipe for the everything erasure (K046 chunk). */
  async deleteAllForUser(userId: string, trx?: TransactionClientContract): Promise<number> {
    const [deleted] = await FeedItem.query({ client: trx })
      .withScopes((scope) => scope.forUser(userId))
      .delete()
    return deleted
  }
}
