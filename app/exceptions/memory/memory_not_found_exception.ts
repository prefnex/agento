import { Exception } from '@adonisjs/core/exceptions'

/**
 * A memory that does not exist for this user (IAM-12 existence hiding:
 * foreign ids answer exactly like missing ones).
 */
export default class MemoryNotFoundException extends Exception {
  static status = 404
  static code = 'MEMORY_NOT_FOUND'

  constructor() {
    super('The memory was not found.', {
      code: 'MEMORY_NOT_FOUND',
      status: 404,
    })
  }
}
