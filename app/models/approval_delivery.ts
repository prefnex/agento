import { scope } from '@adonisjs/lucid/orm'
import { ApprovalDeliverySchema } from '#database/schema'

export default class ApprovalDelivery extends ApprovalDeliverySchema {
  static forUser = scope((query, userId: string) => {
    query.where('user_id', userId)
  })
}
