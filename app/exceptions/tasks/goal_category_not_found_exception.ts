import { Exception } from '@adonisjs/core/exceptions'

/** Unknown category id/key for a new goal (K052, TSK-14). */
export default class GoalCategoryNotFoundException extends Exception {
  static status = 404
  static code = 'GOAL_CATEGORY_NOT_FOUND'

  constructor() {
    super('Goal category not found.', { code: 'GOAL_CATEGORY_NOT_FOUND', status: 404 })
  }
}
