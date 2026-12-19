import { scope } from '@adonisjs/lucid/orm'
import { MessageDedupeKeySchema } from '#database/schema'

export default class MessageDedupeKey extends MessageDedupeKeySchema {
  static forUser = scope((query, userId: string) => {
    query.where('user_id', userId)
  })
}
