import { column, hasMany, scope } from '@adonisjs/lucid/orm'
import type { HasMany } from '@adonisjs/lucid/types/relations'
import { SpaceSchema } from '#database/schema'
import SpaceItem from '#models/space_item'

/**
 * One user-named grouping of their existing things (K069, P023
 * SPC-01/SPC-05, database.md §7.2). The space row owns only the
 * name/description; membership lives in `space_items` by reference
 * (SPC-02) — deleting the space cascades to those rows and leaves
 * the grouped things untouched (SPC-04).
 */
export default class Space extends SpaceSchema {
  static forUser = scope((query, userId: string) => {
    query.where('user_id', userId)
  })

  @hasMany(() => SpaceItem)
  declare items: HasMany<typeof SpaceItem>

  @column({ serializeAs: null })
  declare userId: string
}
