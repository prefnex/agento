import { column, scope } from '@adonisjs/lucid/orm'
import { MemoryEmbeddingSchema } from '#database/schema'

export default class MemoryEmbedding extends MemoryEmbeddingSchema {
  static forUser = scope((query, userId: string) => {
    query.where('user_id', userId)
  })

  // The vector never leaves the server; transformers pick explicit
  // fields, and serialization drops it even if a row is serialized whole.
  @column({ serializeAs: null })
  declare embedding: unknown
}
