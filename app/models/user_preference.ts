import { scope } from '@adonisjs/lucid/orm'
import { UserPreferenceSchema } from '#database/schema'

export default class UserPreference extends UserPreferenceSchema {
  static forUser = scope((query, userId: string) => {
    query.where('user_id', userId)
  })
}
