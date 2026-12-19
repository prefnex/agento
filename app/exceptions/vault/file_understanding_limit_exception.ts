import { Exception } from '@adonisjs/core/exceptions'

/**
 * A worker guard stopped the file before or during parsing (FIL-11):
 * input over the byte cap, a zip-shaped container whose central
 * directory declares more uncompressed data than the ceiling allows
 * (zip-bomb shape), or extraction exceeding the job timeout. Always
 * permanent for this file — retrying the same bytes changes nothing.
 * The message carries only the limit name, never file content.
 */
export default class FileUnderstandingLimitException extends Exception {
  static status = 413
  static code = 'FILE_UNDERSTANDING_LIMIT'

  constructor(limit: string) {
    super(`The file exceeds the ${limit} limit for understanding.`, {
      code: 'FILE_UNDERSTANDING_LIMIT',
      status: 413,
    })
  }
}
