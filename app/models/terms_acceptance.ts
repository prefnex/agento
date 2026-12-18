import { scope } from '@adonisjs/lucid/orm'
import { TermsAcceptanceSchema } from '#database/schema'

export default class TermsAcceptance extends TermsAcceptanceSchema {
  static forUser = scope((query, userId: string) => {
    query.where('user_id', userId)
  })
}
