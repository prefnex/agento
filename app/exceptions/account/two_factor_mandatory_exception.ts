import { Exception } from '@adonisjs/core/exceptions'

export default class TwoFactorMandatoryException extends Exception {
  static status = 403
  static code = 'TWO_FACTOR_MANDATORY'

  constructor() {
    super('Two-factor authentication is required for your account and cannot be turned off.', {
      code: 'TWO_FACTOR_MANDATORY',
      status: 403,
    })
  }
}
