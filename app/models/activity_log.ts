import { scope } from '@adonisjs/lucid/orm'
import { ActivityLogSchema } from '#database/schema'

export default class ActivityLog extends ActivityLogSchema {
  static forUser = scope((query, userId: string) => {
    query.where('user_id', userId)
  })
}
