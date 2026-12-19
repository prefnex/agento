import { Exception } from '@adonisjs/core/exceptions'

/** A storage backend row that does not exist. */
export default class StorageBackendNotFoundException extends Exception {
  static status = 404
  static code = 'STORAGE_BACKEND_NOT_FOUND'

  constructor() {
    super('The storage backend was not found.', {
      code: 'STORAGE_BACKEND_NOT_FOUND',
      status: 404,
    })
  }
}
