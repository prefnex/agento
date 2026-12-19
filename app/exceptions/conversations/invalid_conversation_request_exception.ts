import { Exception } from '@adonisjs/core/exceptions'

export default class InvalidConversationRequestException extends Exception {
  static status = 422
  static code = 'INVALID_CONVERSATION_REQUEST'

  constructor(message = 'The conversation request is invalid.') {
    super(message, {
      code: 'INVALID_CONVERSATION_REQUEST',
      status: 422,
    })
  }
}
