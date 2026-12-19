import { Exception } from '@adonisjs/core/exceptions'

/**
 * A vault operation the current tree state forbids (moving a folder
 * into itself, opening a file for support without a reason, …).
 */
export default class VaultInvalidOperationException extends Exception {
  static status = 422
  static code = 'VAULT_INVALID_OPERATION'

  constructor(message = 'This vault operation is not allowed.') {
    super(message, { code: 'VAULT_INVALID_OPERATION', status: 422 })
  }
}
