import { column, scope } from '@adonisjs/lucid/orm'
import { UserDeviceSchema } from '#database/schema'
import type { ScreenControlSupport } from '#contracts/screen_control'

export default class UserDevice extends UserDeviceSchema {
  @column()
  declare screenControlSupport: ScreenControlSupport | null

  static forUser = scope((query, userId: string) => {
    query.where('user_id', userId)
  })
}
