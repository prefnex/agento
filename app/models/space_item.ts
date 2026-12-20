import { column, scope } from '@adonisjs/lucid/orm'
import { SpaceItemSchema } from '#database/schema'

/** Groupable item kinds (database.md §7.2), mirrored by the migration CHECK. */
export const SPACE_ITEM_TYPES = [
  'conversation',
  'vault_file',
  'task',
  'goal',
  'reminder',
  'monitor',
] as const
export type SpaceItemType = (typeof SPACE_ITEM_TYPES)[number]

export function isSpaceItemType(value: string): value is SpaceItemType {
  return (SPACE_ITEM_TYPES as readonly string[]).includes(value)
}

/**
 * One membership row: a reference from a space to an owned thing in
 * another module (SPC-02) — never a copy, and `item_id` carries no
 * FK (§7.2). `user_id` always equals the space owner's (= the item
 * owner's, OVR-24); the repository enforces it on every read/write.
 */
export default class SpaceItem extends SpaceItemSchema {
  static forUser = scope((query, userId: string) => {
    query.where('user_id', userId)
  })

  @column({ serializeAs: null })
  declare userId: string
}
