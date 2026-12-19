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

/**
 * The MEM-09 paste (K045): built per request from the instance
 * `memory_import_max_chars` cap so an oversize paste is rejected with
 * a localized 422 before any classification call is made.
 */
export function createMemoryImportPasteValidator(maxChars: number) {
  return vine.create({
    rawText: vine.string().trim().minLength(1).maxLength(maxChars),
  })
}

/** The review selection (K045): indexes into the import's candidates. */
export const memoryImportSelectValidator = vine.create({
  indexes: vine.array(vine.number().withoutDecimals().min(0)),
})

/** The PRV-02 auto-save switch: one boolean preference. */
export const updateAutoMemoryValidator = vine.create({
  autoMemory: vine.boolean(),
})
