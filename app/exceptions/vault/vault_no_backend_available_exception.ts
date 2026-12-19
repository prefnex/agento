import { Exception } from '@adonisjs/core/exceptions'

/**
 * No `active` managed backend can take a new file (FS-10): every
 * backend is read-only/draining or at capacity.
 */
export default class VaultNoBackendAvailableException extends Exception {
  static status = 503
  static code = 'VAULT_NO_BACKEND_AVAILABLE'

  constructor() {
    super('No storage backend is available for a new file.', {
      code: 'VAULT_NO_BACKEND_AVAILABLE',
      status: 503,
    })
  }
}
