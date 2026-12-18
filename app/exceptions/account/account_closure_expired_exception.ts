import { Exception } from '@adonisjs/core/exceptions'

export default class AccountClosureExpiredException extends Exception {
  static status = 410
  static code = 'ACCOUNT_CLOSURE_EXPIRED'

  constructor() {
    super('This account can no longer be reopened.', {
      code: 'ACCOUNT_CLOSURE_EXPIRED',
      status: 410,
    })
  }
}
