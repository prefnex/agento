import { column, scope } from '@adonisjs/lucid/orm'
import { VaultFileSchema } from '#database/schema'

export const VAULT_FILE_ORIGINS = ['user', 'generated', 'draft', 'chat'] as const
export type VaultFileOrigin = (typeof VAULT_FILE_ORIGINS)[number]

/** K051 understanding pipeline state (FIL-22); orthogonal to `status`. */
export const VAULT_UNDERSTANDING_STATUSES = ['pending', 'ready', 'failed'] as const
export type VaultUnderstandingStatus = (typeof VAULT_UNDERSTANDING_STATUSES)[number]

export const VAULT_FILE_STATUSES = [
  'pending_upload',
  'available',
  'missing',
  'transferring',
] as const
export type VaultFileStatus = (typeof VAULT_FILE_STATUSES)[number]

export const VAULT_MEDIA_KINDS = ['document', 'image', 'video', 'audio', 'other'] as const
export type VaultMediaKind = (typeof VAULT_MEDIA_KINDS)[number]

/**
 * One encrypted vault file (K049, database.md §4): metadata here,
 * ciphertext bytes on the row's `storage_backends` disk under a
 * random `storage_key` (FS-06/FS-09). The wrapped per-file key and
 * the encrypted summary are excluded from default serialization so
 * a stray `toJSON()` can never carry them (SCR-05 precedent).
 * `deletedAt` is the soft delete (DAT-11): trashed rows stay
 * restorable for 30 days (FS-13).
 */
export default class VaultFile extends VaultFileSchema {
  static forUser = scope((query, userId: string) => {
    query.where('user_id', userId)
  })

  @column({ serializeAs: null })
  declare wrappedFileKey: Buffer

  @column({ serializeAs: null })
  declare summaryEncrypted: Buffer | null
}
