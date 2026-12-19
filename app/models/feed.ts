import { scope } from '@adonisjs/lucid/orm'
import { FeedSchema } from '#database/schema'

/** Feed states (database.md §7.1), mirrored by the migration CHECK. */
export const FEED_STATUSES = ['active', 'paused'] as const
export type FeedStatus = (typeof FEED_STATUSES)[number]

export default class Feed extends FeedSchema {
  static forUser = scope((query, userId: string) => {
    query.where('user_id', userId)
  })
}
