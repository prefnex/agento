import { Exception } from '@adonisjs/core/exceptions'

export default class InvalidAuthTokenException extends Exception {
  static status = 400
  static code = 'INVALID_AUTH_TOKEN'

  constructor() {
    super('This verification link is invalid or has expired.', {
      code: 'INVALID_AUTH_TOKEN',
      status: 400,
    })
  }
}
