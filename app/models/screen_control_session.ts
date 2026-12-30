import { column, scope } from '@adonisjs/lucid/orm'
import { ScreenControlSessionSchema } from '#database/schema'
import type {
  DeviceSessionKind,
  ScreenControlEndReason,
  ScreenControlSessionStatus,
} from '#contracts/screen_control'

export default class ScreenControlSession extends ScreenControlSessionSchema {
  @column()
  declare status: ScreenControlSessionStatus

  @column()
  declare kind: DeviceSessionKind

  @column()
  declare endReason: ScreenControlEndReason | null

  static forUser = scope((query, userId: string) => {
    query.where('user_id', userId)
  })
}
