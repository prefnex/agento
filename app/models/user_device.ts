import { scope } from '@adonisjs/lucid/orm'
import { UserDeviceSchema } from '#database/schema'

export default class UserDevice extends UserDeviceSchema {
  static forUser = scope((query, userId: string) => {
    query.where('user_id', userId)
  })
}
