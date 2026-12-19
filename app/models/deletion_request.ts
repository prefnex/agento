import { column, scope } from '@adonisjs/lucid/orm'
import { DeletionRequestSchema } from '#database/schema'

/** The five erasure scopes (FGT-02), mirrored by the migration CHECK. */
export const ERASURE_SCOPES = ['item', 'topic', 'conversation', 'file', 'everything'] as const
export type ErasureScope = (typeof ERASURE_SCOPES)[number]

/** Lifecycle (database.md §8): pending preview → applied → purged. */
export const DELETION_REQUEST_STATUSES = ['pending', 'applied', 'purged'] as const
export type DeletionRequestStatus = (typeof DELETION_REQUEST_STATUSES)[number]

export default class DeletionRequest extends DeletionRequestSchema {
  static forUser = scope((query, userId: string) => {
    query.where('user_id', userId)
  })

  // `target` carries ids only (never content, FGT-06) — excluded from
  // default serialization anyway so a stray toJSON() cannot leak the
  // resolved set into a page or a log line.
  @column({ serializeAs: null })
  declare target: Record<string, unknown>
}
