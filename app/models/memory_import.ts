import { scope } from '@adonisjs/lucid/orm'
import { MemoryImportSchema } from '#database/schema'
import type { MemoryType } from '#models/memory'

/** database.md §3: review (awaiting selection) | saved | cancelled. */
export const MEMORY_IMPORT_STATUSES = ['review', 'saved', 'cancelled'] as const
export type MemoryImportStatus = (typeof MEMORY_IMPORT_STATUSES)[number]

/**
 * One typed candidate the classifier extracted from a pasted answer
 * (MEM-09): a MEM-03 type, the (scrubbed, trimmed) content, and the
 * MEM-04 sensitive flag. This is the ONLY shape the paste survives
 * as — the raw pasted text is dropped in-memory during classification.
 */
export interface MemoryImportCandidate {
  type: MemoryType
  content: string
  sensitive: boolean
}

export default class MemoryImport extends MemoryImportSchema {
  static forUser = scope((query, userId: string) => {
    query.where('user_id', userId)
  })

  declare status: MemoryImportStatus
}
