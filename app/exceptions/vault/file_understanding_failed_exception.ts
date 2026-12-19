import { Exception } from '@adonisjs/core/exceptions'

/**
 * Extraction ran but produced nothing readable (empty text layer and
 * no vision text — e.g. a blank scanned page). Permanent for these
 * bytes: the job marks the file failed without burning retries.
 */
export default class FileUnderstandingFailedException extends Exception {
  static status = 422
  static code = 'FILE_UNDERSTANDING_FAILED'

  constructor() {
    super('The file could not be understood.', {
      code: 'FILE_UNDERSTANDING_FAILED',
      status: 422,
    })
  }
}
