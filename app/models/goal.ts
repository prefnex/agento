import { scope } from '@adonisjs/lucid/orm'
import { GoalSchema } from '#database/schema'

/** Goal states (database.md §6), mirrored by the migration CHECK. */
export const GOAL_STATUSES = ['active', 'done', 'archived'] as const
export type GoalStatus = (typeof GOAL_STATUSES)[number]

export default class Goal extends GoalSchema {
  static forUser = scope((query, userId: string) => {
    query.where('user_id', userId)
  })
}
