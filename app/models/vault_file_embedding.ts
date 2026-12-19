import { scope } from '@adonisjs/lucid/orm'
import { VaultFileEmbeddingSchema } from '#database/schema'

/**
 * The summary embedding of one vault file (K049 creates the table;
 * K051 populates it — T201 VEC-13 seam).
 */
export default class VaultFileEmbedding extends VaultFileEmbeddingSchema {
  static forUser = scope((query, userId: string) => {
    query.where('user_id', userId)
  })
}
