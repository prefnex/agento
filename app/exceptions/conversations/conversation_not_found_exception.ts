import { Exception } from '@adonisjs/core/exceptions'

export default class ConversationNotFoundException extends Exception {
  static status = 404
  static code = 'CONVERSATION_NOT_FOUND'

  constructor() {
    super('Conversation not found.', { code: 'CONVERSATION_NOT_FOUND', status: 404 })
  }
}
