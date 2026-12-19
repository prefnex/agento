import { Exception } from '@adonisjs/core/exceptions'

/**
 * A key export was requested while a rotation is still draining
 * (K048, ENC-22): a bundle taken mid-rotation cannot name one key that
 * unwraps every wrapped file key, so the export is refused until the
 * rotation completes. The message never carries key material.
 */
export default class VaultRotationInProgressException extends Exception {
  static status = 409
  static code = 'VAULT_ROTATION_IN_PROGRESS'

  constructor() {
    super('Vault key rotation is in progress. Please try again once it finishes.', {
      code: 'VAULT_ROTATION_IN_PROGRESS',
      status: 409,
    })
  }
}
