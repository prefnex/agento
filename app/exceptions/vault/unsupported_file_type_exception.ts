import { Exception } from '@adonisjs/core/exceptions'

/**
 * The file's type is outside the T304 table (FIL-01) — legacy DOC/XLS,
 * executables, archives and anything else without a reading path.
 * Typed so the understanding job marks the file failed permanently
 * instead of burning retries on a type that will never parse.
 */
export default class UnsupportedFileTypeException extends Exception {
  static status = 422
  static code = 'FILE_TYPE_UNSUPPORTED'

  constructor() {
    super('This file type is not supported.', { code: 'FILE_TYPE_UNSUPPORTED', status: 422 })
  }
}
