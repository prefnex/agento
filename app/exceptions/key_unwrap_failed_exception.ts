import { Exception } from '@adonisjs/core/exceptions'

/**
 * Thrown when a wrapped user key cannot be unwrapped: the ciphertext or
 * nonce was tampered with, or the wrong master key was used (ENC-12/13).
 *
 * The message never includes key material, the nonce, or the ciphertext.
 */
export default class KeyUnwrapFailedException extends Exception {
  static status = 500
  static code = 'KEY_UNWRAP_FAILED'

  constructor(
    message: string = 'Failed to unwrap key: the wrapped key could not be authenticated'
  ) {
    super(message, { code: 'KEY_UNWRAP_FAILED', status: 500 })
  }
}
