import { Exception } from '@adonisjs/core/exceptions'

/** Existence-hiding 404 for connections (IAM-12): foreign ids read as missing. */
export default class ConnectionNotFoundException extends Exception {
  static status = 404
  static code = 'CONNECTION_NOT_FOUND'

  constructor() {
    super('Connection not found.', { code: 'CONNECTION_NOT_FOUND', status: 404 })
  }
}
