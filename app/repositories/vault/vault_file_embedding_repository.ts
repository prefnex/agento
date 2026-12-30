import type { TransactionClientContract } from '@adonisjs/lucid/types/database'
import VaultFile from '#models/vault_file'
import VaultFileEmbedding from '#models/vault_file_embedding'

const SUMMARY_INDEX = -1

function staleSummaries(model: string) {
  return VaultFile.query()
    .where('status', 'available')
    .whereNull('deleted_at')
    .whereNotNull('summary_encrypted')
    .whereNotExists((embedding) => {
      embedding
        .from('vault_file_embeddings')
        .whereColumn('vault_file_embeddings.file_id', 'vault_files.id')
        .where('chunk_index', SUMMARY_INDEX)
        .where('model', model)
    })
}

function staleChunks(model: string) {
  return VaultFileEmbedding.query()
    .where('chunk_index', '>', SUMMARY_INDEX)
    .whereNot('model', model)
    .whereExists((file) => {
      file
        .from('vault_files')
        .whereColumn('vault_files.id', 'vault_file_embeddings.file_id')
        .where('status', 'available')
        .whereNull('deleted_at')
    })
}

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

  /**
   * Users whose files are not all searchable under `model` (AIM-11): a
   * summary with no vector of this model, or a deep-search part of another.
   */
  async findDriftedUserIds(model: string): Promise<string[]> {
    const summaries = await staleSummaries(model).distinct('user_id')
    const chunks = await staleChunks(model).distinct('user_id')
    return [...new Set([...summaries, ...chunks].map((row) => row.userId))].sort()
  }

  /** Own files whose stored summary has no vector of this model. */
  async listStaleSummaries(userId: string, model: string): Promise<string[]> {
    const rows = await staleSummaries(model).select('id').where('user_id', userId).orderBy('id')
    return rows.map((row) => row.id)
  }

  /** Own files with deep-search parts of another model. */
  async listStaleChunkFiles(userId: string, model: string): Promise<string[]> {
    const rows = await staleChunks(model).distinct('file_id').where('user_id', userId)
    return rows.map((row) => row.fileId)
  }
}
