import { scope } from '@adonisjs/lucid/orm'
import { RecoveryCodeSchema } from '#database/schema'

export default class RecoveryCode extends RecoveryCodeSchema {
  static forUser = scope((query, userId: string) => {
    query.where('user_id', userId)
  })
}
