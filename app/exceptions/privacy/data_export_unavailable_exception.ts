import { Exception } from '@adonisjs/core/exceptions'

export default class DataExportUnavailableException extends Exception {
  static status = 422
  static code = 'DATA_EXPORT_UNAVAILABLE'

  constructor(message: string) {
    super(message, { code: 'DATA_EXPORT_UNAVAILABLE', status: 422 })
  }
}
