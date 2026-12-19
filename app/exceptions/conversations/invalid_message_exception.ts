import { Exception } from '@adonisjs/core/exceptions'

export default class InvalidMessageException extends Exception {
  static status = 422
  static code = 'INVALID_MESSAGE'

  constructor(message = 'The message is invalid.') {
    super(message, {
      code: 'INVALID_MESSAGE',
      status: 422,
    })
  }
}
