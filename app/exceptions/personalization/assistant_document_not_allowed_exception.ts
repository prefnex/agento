import { Exception } from '@adonisjs/core/exceptions'

export default class AssistantDocumentNotAllowedException extends Exception {
  static status = 422
  static code = 'ASSISTANT_DOCUMENT_NOT_ALLOWED'

  constructor() {
    super("Changing the assistant's documents is disabled on this instance.", {
      code: 'ASSISTANT_DOCUMENT_NOT_ALLOWED',
      status: 422,
    })
  }
}
