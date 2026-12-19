import { Exception } from '@adonisjs/core/exceptions'

/**
 * A memory import that does not exist for this user, is no longer in
 * review, or has expired (IAM-12 existence hiding, mirroring
 * MemoryNotFoundException: foreign and expired ids answer exactly
 * like missing ones).
 */
export default class MemoryImportNotFoundException extends Exception {
  static status = 404
  static code = 'MEMORY_IMPORT_NOT_FOUND'

  constructor() {
    super('The memory import was not found.', {
      code: 'MEMORY_IMPORT_NOT_FOUND',
      status: 404,
    })
  }
}
