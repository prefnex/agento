import { Exception } from '@adonisjs/core/exceptions'

/**
 * The upload would exceed the managed-storage quota (VLT-07/VLT-19).
 * Raised before any byte is streamed to a backend.
 */
export default class VaultQuotaExceededException extends Exception {
  static status = 413
  static code = 'VAULT_QUOTA_EXCEEDED'

  constructor() {
    super('The file does not fit in the remaining vault space.', {
      code: 'VAULT_QUOTA_EXCEEDED',
      status: 413,
    })
  }
}
