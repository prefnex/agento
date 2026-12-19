import { Exception } from '@adonisjs/core/exceptions'

/**
 * The sniffed content type disagrees with the declared extension or
 * MIME type (FIL-10) — e.g. an executable renamed to `.pdf`. The file
 * is rejected before any parser sees it.
 */
export default class FileTypeMismatchException extends Exception {
  static status = 422
  static code = 'FILE_TYPE_MISMATCH'

  constructor() {
    super('The file content does not match its declared type.', {
      code: 'FILE_TYPE_MISMATCH',
      status: 422,
    })
  }
}
