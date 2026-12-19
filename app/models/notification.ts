import { scope } from '@adonisjs/lucid/orm'
import { NotificationSchema } from '#database/schema'

export default class Notification extends NotificationSchema {
  static forUser = scope((query, userId: string) => {
    query.where('user_id', userId)
  })
}
