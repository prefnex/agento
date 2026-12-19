import { Exception } from '@adonisjs/core/exceptions'

/**
 * A stored secret (or the user key wrapping it) failed authenticated
 * decryption: tampered bytes or the wrong key version (ENC-13).
 * Fails closed — the caller gets this typed error, never a partial
 * plaintext, and no key material appears in the message (SCR-05).
 */
export default class SecretDecryptFailedException extends Exception {
  static status = 500
  static code = 'SECRET_DECRYPT_FAILED'

  constructor() {
    super('Secret could not be decrypted.', { code: 'SECRET_DECRYPT_FAILED', status: 500 })
  }
}
