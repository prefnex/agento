import { Exception } from '@adonisjs/core/exceptions'

/** K183: an instance-admin account change the current state forbids. */
export default class InvalidAccountTransitionException extends Exception {
  static status = 422
  static code = 'ACCOUNT_INVALID_TRANSITION'

  constructor(message = 'This account change is not allowed in its current state.') {
    super(message, { code: 'ACCOUNT_INVALID_TRANSITION', status: 422 })
  }
}
