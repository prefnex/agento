import { scope } from '@adonisjs/lucid/orm'
import { AssistantDocumentVersionSchema } from '#database/schema'

export default class AssistantDocumentVersion extends AssistantDocumentVersionSchema {
  static forUser = scope((query, userId: string) => {
    query.where('user_id', userId)
  })
}
