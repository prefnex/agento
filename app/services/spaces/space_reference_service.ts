import { inject } from '@adonisjs/core'
import type { TransactionClientContract } from '@adonisjs/lucid/types/database'
import SpaceRepository from '#repositories/spaces/space_repository'
import { isSpaceItemType } from '#models/space_item'

/**
 * Tx-joining reference cleanup (K069, database.md §7.2): deletes
 * every `space_items` row pointing at one item, inside the caller's
 * transaction, so a permanent removal never leaves a dangling
 * grouping behind. Owner services inject this small service (never
 * `SpaceService` itself, which reads back through the owner
 * services — that pair would be circular, ARC-32);
 * `SpaceService.removeItemByReference` delegates here.
 */
@inject()
export default class SpaceReferenceService {
  constructor(private spaces: SpaceRepository) {}

  /** Removes all memberships of one item reference in `trx`. */
  async removeItemByReference(
    itemType: string,
    itemId: string,
    trx: TransactionClientContract
  ): Promise<number> {
    if (!isSpaceItemType(itemType)) {
      return 0
    }
    return this.spaces.deleteByReference(itemType, itemId, trx)
  }
}
