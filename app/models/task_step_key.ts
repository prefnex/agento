import { scope } from '@adonisjs/lucid/orm'
import { TaskStepKeySchema } from '#database/schema'

export default class TaskStepKey extends TaskStepKeySchema {
  static forUser = scope((query, userId: string) => {
    query.where('user_id', userId)
  })
}
