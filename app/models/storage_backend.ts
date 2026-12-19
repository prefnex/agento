import { column } from '@adonisjs/lucid/orm'
import { StorageBackendSchema } from '#database/schema'

export const STORAGE_BACKEND_KINDS = ['local', 's3'] as const
export type StorageBackendKind = (typeof STORAGE_BACKEND_KINDS)[number]

export const STORAGE_BACKEND_STATUSES = ['active', 'read_only', 'draining'] as const
export type StorageBackendStatus = (typeof STORAGE_BACKEND_STATUSES)[number]

/**
 * One physical managed-storage location (K049, T202 FS-08): a local
 * disk or an S3-compatible bucket behind FlyDrive. The encrypted
 * driver config (connection secrets, FS-12) is excluded from default
 * serialization so a stray `toJSON()` can never carry it.
 */
export default class StorageBackend extends StorageBackendSchema {
  @column({ serializeAs: null })
  declare configEncrypted: Buffer
}
