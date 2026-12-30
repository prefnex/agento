import { column, scope } from '@adonisjs/lucid/orm'
import { UserDeviceSchema } from '#database/schema'
import type { DeviceSystem, ScreenControlSupport } from '#contracts/screen_control'

export default class UserDevice extends UserDeviceSchema {
  @column()
  declare screenControlSupport: ScreenControlSupport | null

  @column()
  declare systemInfo: DeviceSystem | null

  static forUser = scope((query, userId: string) => {
    query.where('user_id', userId)
  })
}
