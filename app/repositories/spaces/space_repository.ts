import type { TransactionClientContract } from '@adonisjs/lucid/types/database'
import { DateTime } from 'luxon'
import Space from '#models/space'
import SpaceItem, { type SpaceItemType } from '#models/space_item'

export interface NewSpaceRecord {
  userId: string
  name: string
  description: string | null
}

export interface SpacePatch {
  name?: string
  description?: string | null
}

export interface NewSpaceItemRecord {
  userId: string
  spaceId: string
  itemType: SpaceItemType
  itemId: string
}

/**
 * Spaces (K069, database.md §7.2, ARC-10..12): every query is
 * `userId`-scoped — a foreign space reads as missing (SPC-05) — and
 * membership rows always carry the owner's `user_id` (OVR-24).
 * Deleting a space cascades to `space_items` only (SPC-04); the
 * grouped things live in their owner modules and are untouched.
 */
export default class SpaceRepository {
  createSpace(record: NewSpaceRecord, trx?: TransactionClientContract): Promise<Space> {
    return Space.create(
      { userId: record.userId, name: record.name, description: record.description },
      { client: trx }
    )
  }

  async findByIdForUser(
    userId: string,
    spaceId: string,
    trx?: TransactionClientContract
  ): Promise<Space | null> {
    return (
      (await Space.query({ client: trx })
        .withScopes((scope) => scope.forUser(userId))
        .where('id', spaceId)
        .first()) ?? null
    )
  }

  /** The owner's spaces, most recently updated first. */
  findForUser(userId: string, trx?: TransactionClientContract): Promise<Space[]> {
    return Space.query({ client: trx })
      .withScopes((scope) => scope.forUser(userId))
      .orderBy('updated_at', 'desc')
  }

  countForUser(userId: string, trx?: TransactionClientContract): Promise<number> {
    return Space.query({ client: trx })
      .withScopes((scope) => scope.forUser(userId))
      .count('* as total')
      .then((rows) => Number(rows[0].$extras.total))
  }

  private patchData(patch: SpacePatch): Record<string, unknown> {
    const data: Record<string, unknown> = {}
    if (patch.name !== undefined) data.name = patch.name
    if (patch.description !== undefined) data.description = patch.description
    return data
  }

  /** Owner-scoped merge patch; resolves the fresh row or null. */
  async updateSpace(
    userId: string,
    spaceId: string,
    patch: SpacePatch,
    trx?: TransactionClientContract
  ): Promise<Space | null> {
    const [updated] = await Space.query({ client: trx })
      .withScopes((scope) => scope.forUser(userId))
      .where('id', spaceId)
      .update(this.patchData(patch))
    if (updated === 0) {
      return null
    }
    return this.findByIdForUser(userId, spaceId, trx)
  }

  /** Deletes the space row only; `space_items` cascade (SPC-04). */
  async deleteSpace(
    userId: string,
    spaceId: string,
    trx?: TransactionClientContract
  ): Promise<boolean> {
    const [deleted] = await Space.query({ client: trx })
      .withScopes((scope) => scope.forUser(userId))
      .where('id', spaceId)
      .delete()
    return deleted > 0
  }

  /** Owner-scoped wipe for the everything erasure (K069 step 6). */
  async deleteAllForUser(userId: string, trx?: TransactionClientContract): Promise<number> {
    const [deleted] = await Space.query({ client: trx })
      .withScopes((scope) => scope.forUser(userId))
      .delete()
    return deleted
  }

  async findItemForUser(
    userId: string,
    spaceId: string,
    itemType: SpaceItemType,
    itemId: string,
    trx?: TransactionClientContract
  ): Promise<SpaceItem | null> {
    return (
      (await SpaceItem.query({ client: trx })
        .withScopes((scope) => scope.forUser(userId))
        .where({ space_id: spaceId, item_type: itemType, item_id: itemId })
        .first()) ?? null
    )
  }

  /**
   * Adds one membership by reference (SPC-02). A duplicate resolves
   * to the existing row with `inserted: false` — the UNIQUE
   * constraint is the backstop for a raced double-add.
   */
  async addItem(
    record: NewSpaceItemRecord,
    trx?: TransactionClientContract
  ): Promise<{ item: SpaceItem; inserted: boolean }> {
    const existing = await this.findItemForUser(
      record.userId,
      record.spaceId,
      record.itemType,
      record.itemId,
      trx
    )
    if (existing) {
      return { item: existing, inserted: false }
    }
    try {
      const item = await SpaceItem.create(
        {
          userId: record.userId,
          spaceId: record.spaceId,
          itemType: record.itemType,
          itemId: record.itemId,
          addedAt: DateTime.now(),
        },
        { client: trx }
      )
      return { item, inserted: true }
    } catch (error) {
      const code = error instanceof Error && 'code' in error ? error.code : undefined
      if (code === '23505') {
        const raced = await this.findItemForUser(
          record.userId,
          record.spaceId,
          record.itemType,
          record.itemId,
          trx
        )
        if (raced) {
          return { item: raced, inserted: false }
        }
      }
      throw error
    }
  }

  /** Removes one membership of the owner's space; true when a row went. */
  async removeItem(
    userId: string,
    spaceId: string,
    itemType: SpaceItemType,
    itemId: string,
    trx?: TransactionClientContract
  ): Promise<boolean> {
    const [deleted] = await SpaceItem.query({ client: trx })
      .withScopes((scope) => scope.forUser(userId))
      .where({ space_id: spaceId, item_type: itemType, item_id: itemId })
      .delete()
    return deleted > 0
  }

  /**
   * Every space of the owner containing one item (K070: a
   * conversation can be grouped in several spaces, SPC-02), in
   * the order the conversation was added to each.
   */
  async findForUserContainingItem(
    userId: string,
    itemType: SpaceItemType,
    itemId: string,
    trx?: TransactionClientContract
  ): Promise<Space[]> {
    const memberships = await SpaceItem.query({ client: trx })
      .withScopes((scope) => scope.forUser(userId))
      .where({ item_type: itemType, item_id: itemId })
      .orderBy('added_at', 'asc')
    if (memberships.length === 0) {
      return []
    }
    const spaceIds = [...new Set(memberships.map((membership) => membership.spaceId))]
    const spaces = await Space.query({ client: trx })
      .withScopes((scope) => scope.forUser(userId))
      .whereIn('id', spaceIds)
    const byId = new Map(spaces.map((space) => [space.id, space]))
    return spaceIds
      .map((spaceId) => byId.get(spaceId))
      .filter((space): space is Space => space !== undefined)
  }

  /** The space's memberships in the order they were added. */
  listItemsForUser(
    userId: string,
    spaceId: string,
    trx?: TransactionClientContract
  ): Promise<SpaceItem[]> {
    return SpaceItem.query({ client: trx })
      .withScopes((scope) => scope.forUser(userId))
      .where('space_id', spaceId)
      .orderBy('added_at', 'asc')
  }

  /** The owner's spaces containing one item, in membership order. */
  async findSpacesForItemForUser(
    userId: string,
    itemType: SpaceItemType,
    itemId: string,
    trx?: TransactionClientContract
  ): Promise<Space[]> {
    const memberships = await SpaceItem.query({ client: trx })
      .withScopes((scope) => scope.forUser(userId))
      .where({ item_type: itemType, item_id: itemId })
      .orderBy('added_at', 'asc')
    if (memberships.length === 0) {
      return []
    }
    const spaces = await Space.query({ client: trx })
      .withScopes((scope) => scope.forUser(userId))
      .whereIn(
        'id',
        memberships.map((membership) => membership.spaceId)
      )
    const byId = new Map(spaces.map((space) => [space.id, space]))
    return memberships
      .map((membership) => byId.get(membership.spaceId))
      .filter((space): space is Space => space !== undefined)
  }

  /** Membership counts keyed by space id (the dashboard rows). */
  async countItemsBySpaceForUser(
    userId: string,
    trx?: TransactionClientContract
  ): Promise<Record<string, number>> {
    const rows = await SpaceItem.query({ client: trx })
      .withScopes((scope) => scope.forUser(userId))
      .select('space_id')
      .count('* as total')
      .groupBy('space_id')
    const counts: Record<string, number> = {}
    for (const row of rows) {
      counts[row.spaceId] = Number(row.$extras.total)
    }
    return counts
  }

  /**
   * Deletes every membership pointing at one item (database.md
   * §7.2): called by the owner service inside its permanent-removal
   * transaction. Item ids are UUIDs, unique across owners.
   */
  async deleteByReference(
    itemType: SpaceItemType,
    itemId: string,
    trx?: TransactionClientContract
  ): Promise<number> {
    const [deleted] = await SpaceItem.query({ client: trx })
      .where({ item_type: itemType, item_id: itemId })
      .delete()
    return deleted
  }

  /** Every membership row (the weekly orphan sweep's scan set). */
  listAllItems(trx?: TransactionClientContract): Promise<SpaceItem[]> {
    return SpaceItem.query({ client: trx }).orderBy('added_at', 'asc')
  }

  /** Deletes membership rows by id (the orphan sweep's delete). */
  async deleteItemsByIds(ids: string[], trx?: TransactionClientContract): Promise<number> {
    if (ids.length === 0) {
      return 0
    }
    const [deleted] = await SpaceItem.query({ client: trx }).whereIn('id', ids).delete()
    return deleted
  }
}
