import { Exception } from '@adonisjs/core/exceptions'

export default class TwoFactorNotEnabledException extends Exception {
  static status = 400
  static code = 'TWO_FACTOR_NOT_ENABLED'

  constructor() {
    super('Two-factor authentication is not enabled for this account.', {
      code: 'TWO_FACTOR_NOT_ENABLED',
      status: 400,
    })
  }
}
