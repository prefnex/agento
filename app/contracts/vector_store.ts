import type { TransactionClientContract } from '@adonisjs/lucid/types/database'

/**
 * The vector search seam (T201 VEC-02): any code that stores or searches
 * embeddings talks only to this contract and never knows where vectors
 * live. pgvector is the only adapter for now (VEC-01); a Qdrant adapter
 * joins through this same shape when the VEC-10..12 transfer conditions
 * are met. K051 adds vault-file embeddings as a second table.
 */
export type VectorStoreTable = 'memory_embeddings' | 'vault_file_embeddings'

export interface VectorStoreRecord {
  table: VectorStoreTable
  /** Row the vector belongs to (memory id / vault file id). */
  recordId: string
  /**
   * Vault chunk discriminator (K051, ENC-42): -1 = the file's summary
   * row, 0..n = deep-search chunk rows. Memory rows always use -1
   * (their table has no such column).
   */
  chunkIndex?: number
  ownerId: string
  /** Catalog model key that computed the vector (VEC-33). */
  model: string
  vector: readonly number[]
}

export interface VectorSearchHit {
  recordId: string
  /** Semantic: cosine similarity 0..1. Keyword: ts_rank for the query. */
  score: number
}

export interface VectorSimilaritySearch {
  table: VectorStoreTable
  ownerId: string
  vector: readonly number[]
  /** Only vectors computed by this model are compared (VEC-33). */
  model: string
  limit: number
  /**
   * Vault only (K051): restrict to summary rows (chunk_index -1),
   * skipping deep-search chunks. Ignored for memories.
   */
  summaryOnly?: boolean
}

export interface VectorKeywordSearch {
  table: VectorStoreTable
  ownerId: string
  query: string
  limit: number
}

export default abstract class VectorStore {
  /** Upsert: storing over an existing record replaces its vector. */
  abstract store(record: VectorStoreRecord, trx?: TransactionClientContract): Promise<void>
  /**
   * Exact cosine search over the owner's rows only (VEC-03) — no shared
   * approximate index is ever filtered down after the fact.
   */
  abstract searchByVector(search: VectorSimilaritySearch): Promise<VectorSearchHit[]>
  /** Postgres full-text half of the hybrid search (VEC-07). */
  abstract searchByKeyword(search: VectorKeywordSearch): Promise<VectorSearchHit[]>
  abstract deleteByRecord(
    table: VectorStoreTable,
    recordId: string,
    trx?: TransactionClientContract
  ): Promise<void>
}
