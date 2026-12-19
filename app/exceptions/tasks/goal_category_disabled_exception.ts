import { Exception } from '@adonisjs/core/exceptions'

/**
 * A disabled category cannot start a new goal (K052, TSK-14): the
 * admin turned it off for creation; existing goals keep theirs.
 */
export default class GoalCategoryDisabledException extends Exception {
  static status = 422
  static code = 'GOAL_CATEGORY_DISABLED'

  constructor() {
    super('Goal category is disabled.', { code: 'GOAL_CATEGORY_DISABLED', status: 422 })
  }
}
