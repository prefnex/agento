import { Exception } from '@adonisjs/core/exceptions'

export default class InvalidRetentionChoiceException extends Exception {
  static status = 422
  static code = 'INVALID_RETENTION_CHOICE'

  constructor(message: string) {
    super(message, { code: 'INVALID_RETENTION_CHOICE', status: 422 })
  }
}
