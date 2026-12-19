import { scope } from '@adonisjs/lucid/orm'
import { ChannelIdentitySchema } from '#database/schema'

export default class ChannelIdentity extends ChannelIdentitySchema {
  static forUser = scope((query, userId: string) => {
    query.where('user_id', userId)
  })
}
