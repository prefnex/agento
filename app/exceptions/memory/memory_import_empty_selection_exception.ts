import { Exception } from '@adonisjs/core/exceptions'

/**
 * Saving an import with an empty effective selection — no candidate
 * indexes, or every index out of range (N3). Raised BEFORE the
 * single-winner claim, so the import stays in review with its
 * candidates intact; the review page's save button is disabled in
 * this state, so this is the service-level backstop (same localized
 * 422 flash pattern as the classification/too-large failures).
 */
export default class MemoryImportEmptySelectionException extends Exception {
  static status = 422
  static code = 'MEMORY_IMPORT_EMPTY_SELECTION'

  constructor() {
    super('Choose at least one item to save.', {
      code: 'MEMORY_IMPORT_EMPTY_SELECTION',
      status: 422,
    })
  }
}
