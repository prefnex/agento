import { Exception } from '@adonisjs/core/exceptions'

/** An upload that carries no file. */
export default class VaultFileRequiredException extends Exception {
  static status = 422
  static code = 'VAULT_FILE_REQUIRED'

  constructor() {
    super('A file is required.', { code: 'VAULT_FILE_REQUIRED', status: 422 })
  }
}
