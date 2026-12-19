import { scope } from '@adonisjs/lucid/orm'
import { MemorySchema } from '#database/schema'

/** The 4 memory types (MEM-03), mirrored by the migration CHECK. */
export const MEMORY_TYPES = ['preference', 'fact', 'commitment', 'person'] as const
export type MemoryType = (typeof MEMORY_TYPES)[number]

/** Where a memory was learned (database.md §3). */
export const MEMORY_SOURCES = ['chat', 'connector', 'dashboard', 'import'] as const
export type MemorySource = (typeof MEMORY_SOURCES)[number]

export default class Memory extends MemorySchema {
  static forUser = scope((query, userId: string) => {
    query.where('user_id', userId)
  })
}
