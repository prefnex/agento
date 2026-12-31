import { Exception } from '@adonisjs/core/exceptions'

export default class AssistantDocumentVersionNotFoundException extends Exception {
  static status = 404
  static code = 'ASSISTANT_DOCUMENT_VERSION_NOT_FOUND'

  constructor() {
    super('This version of the document was not found.', {
      code: 'ASSISTANT_DOCUMENT_VERSION_NOT_FOUND',
      status: 404,
    })
  }
}
