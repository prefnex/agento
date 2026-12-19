import { scope } from '@adonisjs/lucid/orm'
import { FeedItemSchema } from '#database/schema'

export default class FeedItem extends FeedItemSchema {
  static forUser = scope((query, userId: string) => {
    query.where('user_id', userId)
  })
}
