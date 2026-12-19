import { Exception } from '@adonisjs/core/exceptions'

/**
 * A secret write that violates the store's own rules (bad kind, bad
 * allowed host, empty value, …). Messages describe the rule only and
 * never echo the submitted value (SCR-05).
 */
export default class InvalidSecretException extends Exception {
  static status = 422
  static code = 'INVALID_SECRET'

  constructor(message: string) {
    super(message, { code: 'INVALID_SECRET', status: 422 })
  }
}
