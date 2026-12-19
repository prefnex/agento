import vine from '@vinejs/vine'
import { SPACE_ITEM_TYPES } from '#models/space_item'

/**
 * Space create (K069, SPC-01): a trimmed non-empty name and an
 * optional short description. Bounds mirror the service caps
 * (`SPACE_NAME_MAX_LENGTH`/`SPACE_DESCRIPTION_MAX_LENGTH`).
 */

/** Create: name required, description optional. */
export const createSpaceValidator = vine.create({
  name: vine.string().trim().minLength(1).maxLength(200),
  description: vine.string().trim().maxLength(2000).nullable().optional(),
})

/** Update: both fields optional; a present name must be non-empty. */
export const updateSpaceValidator = vine.create({
  name: vine.string().trim().minLength(1).maxLength(200).optional(),
  description: vine.string().trim().maxLength(2000).nullable().optional(),
})

/** Grouping by reference (SPC-02): the owner kind + the item id. */
export const addSpaceItemValidator = vine.create({
  itemType: vine.enum(SPACE_ITEM_TYPES),
  itemId: vine.string().uuid(),
})

/** Membership removal by the same reference. */
export const removeSpaceItemValidator = vine.create({
  itemType: vine.enum(SPACE_ITEM_TYPES),
  itemId: vine.string().uuid(),
})
