import { scope } from '@adonisjs/lucid/orm'
import { VaultTransferSchema } from '#database/schema'

export const VAULT_TRANSFER_STATUSES = ['pending', 'running', 'done', 'failed'] as const
export type VaultTransferStatus = (typeof VAULT_TRANSFER_STATUSES)[number]

/**
 * One between-locations move (K049 creates the table per §4;
 * K050 drives it — VLT-14, FS-07).
 */
export default class VaultTransfer extends VaultTransferSchema {
  static forUser = scope((query, userId: string) => {
    query.where('user_id', userId)
  })
}
