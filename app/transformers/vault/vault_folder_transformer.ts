import { BaseTransformer } from '@adonisjs/core/transformers'
import type { VaultFolderResource } from '#services/vault/vault_service'

/** One `/vault` folder row for the sub-sidebar tree. */
export default class VaultFolderTransformer extends BaseTransformer<VaultFolderResource> {
  toObject(): VaultFolderResource {
    return this.pick(this.resource, ['id', 'parentId', 'name', 'createdAt'])
  }
}
