import { Exception } from '@adonisjs/core/exceptions'

/**
 * A vault file that does not exist for this user (IAM-12 existence
 * hiding: foreign ids answer exactly like missing ones).
 */
export default class VaultFileNotFoundException extends Exception {
  static status = 404
  static code = 'VAULT_FILE_NOT_FOUND'

  constructor() {
    super('The file was not found.', { code: 'VAULT_FILE_NOT_FOUND', status: 404 })
  }
}
