import { Exception } from '@adonisjs/core/exceptions'

/** A storage location that does not exist for this user (existence hiding). */
export default class StorageLocationNotFoundException extends Exception {
  static status = 404
  static code = 'STORAGE_LOCATION_NOT_FOUND'

  constructor() {
    super('The storage location was not found.', {
      code: 'STORAGE_LOCATION_NOT_FOUND',
      status: 404,
    })
  }
}
