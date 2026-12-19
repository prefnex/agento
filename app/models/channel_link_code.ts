import { scope } from '@adonisjs/lucid/orm'
import { ChannelLinkCodeSchema } from '#database/schema'

export default class ChannelLinkCode extends ChannelLinkCodeSchema {
  static forUser = scope((query, userId: string) => {
    query.where('user_id', userId)
  })
}
