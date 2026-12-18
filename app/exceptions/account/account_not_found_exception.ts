import { Exception } from '@adonisjs/core/exceptions'

export default class AccountNotFoundException extends Exception {
  static status = 404
  static code = 'ACCOUNT_NOT_FOUND'

  constructor() {
    super('Account not found.', { code: 'ACCOUNT_NOT_FOUND', status: 404 })
  }
}
