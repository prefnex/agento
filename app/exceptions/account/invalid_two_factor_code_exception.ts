import { Exception } from '@adonisjs/core/exceptions'

export default class InvalidTwoFactorCodeException extends Exception {
  static status = 400
  static code = 'INVALID_TWO_FACTOR_CODE'

  constructor() {
    super('That code is invalid. Check the code and try again.', {
      code: 'INVALID_TWO_FACTOR_CODE',
      status: 400,
    })
  }
}
