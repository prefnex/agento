import { scope } from '@adonisjs/lucid/orm'
import { AuthTokenSchema } from '#database/schema'

export default class AuthToken extends AuthTokenSchema {
  static forUser = scope((query, userId: string) => {
    query.where('user_id', userId)
  })
}
