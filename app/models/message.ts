import { scope } from '@adonisjs/lucid/orm'
import { MessageSchema } from '#database/schema'

export default class Message extends MessageSchema {
  static forUser = scope((query, userId: string) => {
    query.where('user_id', userId)
  })
}
