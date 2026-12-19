import type { TransactionClientContract } from '@adonisjs/lucid/types/database'
import VaultFileEmbedding from '#models/vault_file_embedding'

/**
 * Chunk-row maintenance for `vault_file_embeddings` (K051, ENC-42):
 * the VectorStore contract owns summary/chunk writes and semantic
 * reads; this repository owns the bulk deletes a preference flip
 * needs (turning deep search off removes every chunk row but keeps
 * the summary rows untouched).
 */
export default class VaultFileEmbeddingRepository {
  /** Deletes all deep-search chunk rows of one user (summary rows stay). */
  async deleteChunksForUser(userId: string, trx: TransactionClientContract): Promise<number> {
    const rows = await VaultFileEmbedding.query({ client: trx })
      .where('user_id', userId)
      .where('chunk_index', '>', -1)
      .delete()
    return Number(rows[0] ?? 0)
  }

  /** Deletes all deep-search chunk rows of one file (fresh re-embed). */
  async deleteChunksForFile(
    userId: string,
    fileId: string,
    trx: TransactionClientContract
  ): Promise<number> {
    const rows = await VaultFileEmbedding.query({ client: trx })
      .where('user_id', userId)
      .where('file_id', fileId)
      .where('chunk_index', '>', -1)
      .delete()
    return Number(rows[0] ?? 0)
  }
}
