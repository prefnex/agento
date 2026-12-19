import { Exception } from '@adonisjs/core/exceptions'

/** Existence-hiding 404 for goals (K052, IAM-12): foreign ids read as missing. */
export default class GoalNotFoundException extends Exception {
  static status = 404
  static code = 'GOAL_NOT_FOUND'

  constructor() {
    super('Goal not found.', { code: 'GOAL_NOT_FOUND', status: 404 })
  }
}
