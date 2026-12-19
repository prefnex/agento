import { Exception } from '@adonisjs/core/exceptions'

export default class InvalidEraseConfirmationException extends Exception {
  static status = 422
  static code = 'INVALID_ERASE_CONFIRMATION'

  constructor(message: string) {
    super(message, { code: 'INVALID_ERASE_CONFIRMATION', status: 422 })
  }
}
