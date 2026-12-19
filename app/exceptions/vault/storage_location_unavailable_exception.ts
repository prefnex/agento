import { Exception } from '@adonisjs/core/exceptions'

/**
 * The file's storage location cannot serve its bytes right now
 * (VLT-18): the location is disconnected/unavailable, the file was
 * marked `missing` (abandoned on disconnect or deleted externally,
 * VLT-16/17), or the external backend answered unreachable/5xx.
 * Task execution maps this typed error to `paused_reason = 'file'`.
 */
export default class StorageLocationUnavailableException extends Exception {
  static status = 503
  static code = 'STORAGE_LOCATION_UNAVAILABLE'

  constructor(message = 'This file is not available right now.') {
    super(message, { code: 'STORAGE_LOCATION_UNAVAILABLE', status: 503 })
  }
}
