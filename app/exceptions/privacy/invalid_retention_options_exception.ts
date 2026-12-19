import { Exception } from '@adonisjs/core/exceptions'

export default class InvalidRetentionOptionsException extends Exception {
  static status = 422
  static code = 'INVALID_RETENTION_OPTIONS'

  constructor() {
    super('Those retention options are invalid.', {
      code: 'INVALID_RETENTION_OPTIONS',
      status: 422,
    })
  }
}
