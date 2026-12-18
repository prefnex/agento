import { scope } from '@adonisjs/lucid/orm'
import { AssistantProfileSchema } from '#database/schema'

export default class AssistantProfile extends AssistantProfileSchema {
  static forUser = scope((query, userId: string) => {
    query.where('user_id', userId)
  })
}
