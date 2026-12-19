import { scope } from '@adonisjs/lucid/orm'
import { VaultFolderSchema } from '#database/schema'

/** One user folder in the vault tree (K049, database.md §4). */
export default class VaultFolder extends VaultFolderSchema {
  static forUser = scope((query, userId: string) => {
    query.where('user_id', userId)
  })
}
