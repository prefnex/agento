import { Exception } from '@adonisjs/core/exceptions'

/**
 * The pasted text exceeds the instance `memory_import_max_chars` cap.
 * The controller's Vine validator rejects oversize pastes with a 422
 * error bag first; this is the service-level backstop for direct
 * callers (same localized flash handling).
 */
export default class MemoryImportTooLargeException extends Exception {
  static status = 422
  static code = 'MEMORY_IMPORT_TOO_LARGE'

  constructor() {
    super('The pasted text is too large.', {
      code: 'MEMORY_IMPORT_TOO_LARGE',
      status: 422,
    })
  }
}
