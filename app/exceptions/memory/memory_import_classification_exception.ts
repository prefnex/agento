import { Exception } from '@adonisjs/core/exceptions'

/**
 * The classifier's reply could not be read as typed candidates
 * (unparseable output, or no usable candidate in it). Raised before
 * anything is persisted, so a failed classification leaves no row.
 */
export default class MemoryImportClassificationException extends Exception {
  static status = 422
  static code = 'MEMORY_IMPORT_CLASSIFICATION_FAILED'

  constructor() {
    super('The pasted text could not be read as memory candidates.', {
      code: 'MEMORY_IMPORT_CLASSIFICATION_FAILED',
      status: 422,
    })
  }
}
