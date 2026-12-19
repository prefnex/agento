import { Exception } from '@adonisjs/core/exceptions'

export default class InvalidIdeaRequestException extends Exception {
  static status = 422
  static code = 'INVALID_IDEA_REQUEST'

  constructor(message = 'The idea request is invalid.') {
    super(message, { code: 'INVALID_IDEA_REQUEST', status: 422 })
  }
}
