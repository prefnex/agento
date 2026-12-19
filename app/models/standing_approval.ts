import { scope } from '@adonisjs/lucid/orm'
import { StandingApprovalSchema } from '#database/schema'

export default class StandingApproval extends StandingApprovalSchema {
  static forUser = scope((query, userId: string) => {
    query.where('user_id', userId)
  })
}
