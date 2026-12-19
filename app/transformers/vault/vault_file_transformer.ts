import { BaseTransformer } from '@adonisjs/core/transformers'
import type { VaultFileResource } from '#services/vault/vault_service'

/** One `/vault` file row: metadata only — never keys or locations (K049-R10). */
export type VaultFileData = Omit<VaultFileResource, 'backendId' | 'status'>

export default class VaultFileTransformer extends BaseTransformer<VaultFileResource> {
  toObject(): VaultFileData {
    return this.pick(this.resource, [
      'id',
      'folderId',
      'name',
      'mimeType',
      'mediaKind',
      'sizeBytes',
      'origin',
      'understandingStatus',
      'deletedAt',
      'createdAt',
    ])
  }
}
