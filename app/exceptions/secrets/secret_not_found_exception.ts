import { Exception } from '@adonisjs/core/exceptions'

/**
 * Existence-hiding 404 for user secrets (SCR-05, IAM-12): a foreign or
 * unknown id reads exactly like a missing row, so a caller can never
 * learn that another user's secret exists.
 */
export default class SecretNotFoundException extends Exception {
  static status = 404
  static code = 'SECRET_NOT_FOUND'

  constructor() {
    super('Secret not found.', { code: 'SECRET_NOT_FOUND', status: 404 })
  }
}
