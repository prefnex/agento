import { column, scope } from '@adonisjs/lucid/orm'
import type { ThinkingLevel } from '#contracts/ai_gateway'
import { ConversationSchema } from '#database/schema'

export default class Conversation extends ConversationSchema {
  @column()
  declare thinkingLevel: ThinkingLevel

  static forUser = scope((query, userId: string) => {
    query.where('user_id', userId)
  })
}
