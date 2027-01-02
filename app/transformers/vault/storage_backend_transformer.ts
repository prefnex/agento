import { BaseTransformer } from '@adonisjs/core/transformers'
import type { StorageBackendResource } from '#services/vault/storage_backends_service'

/**
 * One admin storage-backend row (FS-12): name/kind/status/weight/
 * capacity and usage only — the encrypted config never leaves the
 * server through a transformer.
 */
export default class StorageBackendTransformer extends BaseTransformer<StorageBackendResource> {
  toObject(): StorageBackendResource {
    return this.pick(this.resource, [
      'id',
      'name',
      'kind',
      'status',
      'weight',
      'capacityBytes',
      'usedBytes',
      'isPrimary',
      'createdAt',
    ])
  }
}
