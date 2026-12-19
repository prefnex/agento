import { scope } from '@adonisjs/lucid/orm'
import { ConversationSchema } from '#database/schema'

export default class Conversation extends ConversationSchema {
  static forUser = scope((query, userId: string) => {
    query.where('user_id', userId)
  })
}
