import { scope } from '@adonisjs/lucid/orm'
import { UserTotpSchema } from '#database/schema'

export default class UserTotp extends UserTotpSchema {
  // database.md names this table `user_totp` (singular); Lucid would
  // otherwise look for `user_totps`.
  static table = 'user_totp'
  static forUser = scope((query, userId: string) => {
    query.where('user_id', userId)
  })
}
