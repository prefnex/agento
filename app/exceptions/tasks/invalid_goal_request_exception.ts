import { Exception } from '@adonisjs/core/exceptions'

export default class InvalidGoalRequestException extends Exception {
  static status = 422
  static code = 'INVALID_GOAL_REQUEST'

  constructor(message = 'The goal request is invalid.') {
    super(message, { code: 'INVALID_GOAL_REQUEST', status: 422 })
  }
}
