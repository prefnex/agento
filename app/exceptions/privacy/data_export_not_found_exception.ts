import { Exception } from '@adonisjs/core/exceptions'

export default class DataExportNotFoundException extends Exception {
  static status = 404
  static code = 'DATA_EXPORT_NOT_FOUND'

  constructor() {
    super('That export is not available.', { code: 'DATA_EXPORT_NOT_FOUND', status: 404 })
  }
}
