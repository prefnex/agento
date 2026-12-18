import { scope } from '@adonisjs/lucid/orm'
import { PasskeySchema } from '#database/schema'

export default class Passkey extends PasskeySchema {
  static forUser = scope((query, userId: string) => {
    query.where('user_id', userId)
  })
}
