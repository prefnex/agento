import { Exception } from '@adonisjs/core/exceptions'

export default class InvalidPasskeyException extends Exception {
  static status = 400
  static code = 'INVALID_PASSKEY'

  constructor() {
    super('That passkey response is invalid or has expired. Try again.', {
      code: 'INVALID_PASSKEY',
      status: 400,
    })
  }
}
