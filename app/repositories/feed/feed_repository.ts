import type { TransactionClientContract } from '@adonisjs/lucid/types/database'
import { type DateTime } from 'luxon'
import Feed from '#models/feed'
import type { FeedSourceConfig } from '#contracts/feed_source'

export interface NewFeedRecord {
  userId: string
  prompt: string
  sources: FeedSourceConfig[]
  /** Postgres interval text, e.g. `1 day` / `60 minutes`. */
  refreshEvery: string
  nextRefreshAt: DateTime | null
  status: string
}

export interface FeedPatch {
  prompt?: string
  sources?: FeedSourceConfig[]
  /** Postgres interval text. */
  refreshEvery?: string
  lastRefreshedAt?: DateTime | null
  nextRefreshAt?: DateTime | null
  status?: string
}

export { intervalToMinutes, minutesToInterval } from '#models/monitor'

/**
 * Feeds (K058, database.md §7.1): one row per user; Postgres is
 * the source of truth for the refresh schedule, rebuilt into
 * BullMQ by the reconciler after any Redis loss (Q-04/Q-06).
 * Refresh advance is a conditional update keyed on the expected
 * `next_refresh_at`, so a replayed or superseded refresh job
 * does nothing (Q-03).
 */
export default class FeedRepository {
  create(record: NewFeedRecord, trx?: TransactionClientContract): Promise<Feed> {
    return Feed.create(
      {
        userId: record.userId,
        prompt: record.prompt,
        // Knex would send a JS array as a PG array literal, which
        // jsonb rejects — always hand it JSON text.
        sources: JSON.stringify(record.sources) as never,
        refreshEvery: record.refreshEvery,
        nextRefreshAt: record.nextRefreshAt,
        lastRefreshedAt: null,
        status: record.status,
      },
      { client: trx }
    )
  }

  async findForUser(userId: string, trx?: TransactionClientContract): Promise<Feed | null> {
    return (
      (await Feed.query({ client: trx })
        .withScopes((scope) => scope.forUser(userId))
        .first()) ?? null
    )
  }

  /** Every active feed with a scheduled refresh (the reconciler). */
  findActiveScheduled(limit = 500, trx?: TransactionClientContract): Promise<Feed[]> {
    return Feed.query({ client: trx })
      .where('status', 'active')
      .whereNotNull('next_refresh_at')
      .orderBy('next_refresh_at', 'asc')
      .limit(limit)
  }

  private patchData(patch: FeedPatch): Record<string, unknown> {
    const data: Record<string, unknown> = {}
    if (patch.prompt !== undefined) data.prompt = patch.prompt
    if (patch.sources !== undefined) data.sources = JSON.stringify(patch.sources)
    if (patch.refreshEvery !== undefined) data.refreshEvery = patch.refreshEvery
    if (patch.lastRefreshedAt !== undefined)
      data.lastRefreshedAt = patch.lastRefreshedAt?.toJSDate() ?? null
    if (patch.nextRefreshAt !== undefined)
      data.nextRefreshAt = patch.nextRefreshAt?.toJSDate() ?? null
    if (patch.status !== undefined) data.status = patch.status
    return data
  }

  async update(
    userId: string,
    patch: FeedPatch,
    trx?: TransactionClientContract
  ): Promise<boolean> {
    const [updated] = await Feed.query({ client: trx })
      .where('user_id', userId)
      .update(this.patchData(patch))
    return updated > 0
  }

  /**
   * Conditional refresh advance (Q-03): the patch lands only
   * while the row still sits on the expected refresh instant and
   * is active — a replayed/superseded job matches nothing.
   */
  async advanceRefresh(
    userId: string,
    expectedNextRefreshAt: DateTime | null,
    patch: FeedPatch,
    trx?: TransactionClientContract
  ): Promise<boolean> {
    const query = Feed.query({ client: trx }).where('user_id', userId).where('status', 'active')
    if (expectedNextRefreshAt) {
      query.where('next_refresh_at', expectedNextRefreshAt.toJSDate())
    } else {
      query.whereNull('next_refresh_at')
    }
    const [updated] = await query.update(this.patchData(patch))
    return updated > 0
  }

  /** Owner-scoped wipe for the everything erasure (K046 chunk). */
  async deleteForUser(userId: string, trx?: TransactionClientContract): Promise<number> {
    const [deleted] = await Feed.query({ client: trx })
      .withScopes((scope) => scope.forUser(userId))
      .delete()
    return deleted
  }
}
