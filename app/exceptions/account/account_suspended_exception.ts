import { Exception } from '@adonisjs/core/exceptions'

export default class AccountSuspendedException extends Exception {
  static status = 403
  static code = 'ACCOUNT_SUSPENDED'

  constructor() {
    super('This account has been suspended.', { code: 'ACCOUNT_SUSPENDED', status: 403 })
  }
}
