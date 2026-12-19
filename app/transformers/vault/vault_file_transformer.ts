import { BaseTransformer } from '@adonisjs/core/transformers'
import type { VaultFileResource } from '#services/vault/vault_service'

/**
 * One `/vault` file row: metadata only — never keys or physical
 * backend ids (K049-R10). K050 adds `status` (the lost/in-flight
 * state the sheet renders honestly) and `locationId` (which of the
 * user's own locations holds the file — never a backend path).
 */
export type VaultFileData = Omit<VaultFileResource, 'backendId'>

export default class VaultFileTransformer extends BaseTransformer<VaultFileResource> {
  toObject(): VaultFileData {
    return this.pick(this.resource, [
      'id',
      'folderId',
      'locationId',
      'name',
      'mimeType',
      'mediaKind',
      'sizeBytes',
      'origin',
      'status',
      'understandingStatus',
      'deletedAt',
      'createdAt',
    ])
  }
}
