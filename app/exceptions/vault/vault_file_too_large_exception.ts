import { Exception } from '@adonisjs/core/exceptions'

/**
 * The upload exceeds the per-file size cap
 * (`vault_max_file_size_bytes`, VLT-07). Raised before any byte is
 * streamed to a backend.
 */
export default class VaultFileTooLargeException extends Exception {
  static status = 413
  static code = 'VAULT_FILE_TOO_LARGE'

  constructor() {
    super('The file is larger than the maximum allowed size.', {
      code: 'VAULT_FILE_TOO_LARGE',
      status: 413,
    })
  }
}
