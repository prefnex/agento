import { scope } from '@adonisjs/lucid/orm'
import { AssistantDocumentSchema } from '#database/schema'

export default class AssistantDocument extends AssistantDocumentSchema {
  static forUser = scope((query, userId: string) => {
    query.where('user_id', userId)
  })
}
