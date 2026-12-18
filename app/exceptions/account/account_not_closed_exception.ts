import { Exception } from '@adonisjs/core/exceptions'

export default class AccountNotClosedException extends Exception {
  static status = 409
  static code = 'ACCOUNT_NOT_CLOSED'

  constructor() {
    super('This account is not closed.', { code: 'ACCOUNT_NOT_CLOSED', status: 409 })
  }
}
