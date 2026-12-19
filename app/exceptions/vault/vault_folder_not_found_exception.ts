import { Exception } from '@adonisjs/core/exceptions'

/** A vault folder that does not exist for this user (existence hiding). */
export default class VaultFolderNotFoundException extends Exception {
  static status = 404
  static code = 'VAULT_FOLDER_NOT_FOUND'

  constructor() {
    super('The folder was not found.', { code: 'VAULT_FOLDER_NOT_FOUND', status: 404 })
  }
}
