import vine from '@vinejs/vine'
import { MEMORY_TYPES } from '#models/memory'

/** Dashboard list filters (K043): the MEM-03 tab and the search box. */
export const memoryIndexQueryValidator = vine.create({
  type: vine.enum(MEMORY_TYPES).optional(),
  q: vine.string().trim().maxLength(200).optional(),
})

/** In-place correction (MEM-06): the replacement content, nothing else. */
export const updateMemoryValidator = vine.create({
  content: vine.string().trim().minLength(1).maxLength(4000),
})

/** The PRV-02 auto-save switch: one boolean preference. */
export const updateAutoMemoryValidator = vine.create({
  autoMemory: vine.boolean(),
})
