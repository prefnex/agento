import db from '@adonisjs/lucid/services/db'
import type { QueryClientContract, TransactionClientContract } from '@adonisjs/lucid/types/database'
import VectorStore, {
  type VectorKeywordSearch,
  type VectorSearchHit,
  type VectorSimilaritySearch,
  type VectorStoreRecord,
  type VectorStoreTable,
} from '#contracts/vector_store'

/**
 * pgvector adapter for the {@link VectorStore} contract (T201 VEC-01/02):
 * vectors live in Postgres as `halfvec(1024)` (VEC-32) next to the rows
 * they describe, and every query is parameterized with the owner filter
 * in SQL itself (VEC-03) — search is exact over the owner's rows, never
 * a shared ANN index filtered afterwards. The keyword half joins the
 * embedding's memory for its full-text index (VEC-07) and, like the
 * semantic half, only ever returns confirmed memories: pending
 * sensitive saves (confirmed_at null, K044) are invisible to recall.
 *
 * Table names never come from callers: the allowlist below is the only
 * interpolation into SQL, everything else is a bound parameter.
 */
const VECTOR_TABLES: Record<string, true> = {
  memory_embeddings: true,
  vault_file_embeddings: true,
}

function assertTable(table: VectorStoreTable): void {
  if (VECTOR_TABLES[table] !== true) {
    throw new Error(`Unsupported vector table: ${table}`)
  }
}

function vectorLiteral(vector: readonly number[]): string {
  for (const value of vector) {
    if (!Number.isFinite(value)) {
      throw new Error('Embedding vector contains a non-finite value')
    }
  }
  return `[${vector.join(',')}]`
}

/** Escapes LIKE wildcards in a user query (vault name search, K051). */
function escapeLikePattern(value: string): string {
  return value.replace(/[\\%_]/g, (char) => `\\${char}`)
}

function rowsOf(result: unknown): Array<Record<string, unknown>> {
  let rows: unknown = []
  if (Array.isArray(result)) {
    rows = result
  } else if (result && typeof result === 'object' && 'rows' in result) {
    rows = result.rows
  }
  return (Array.isArray(rows) ? rows : []) as Array<Record<string, unknown>>
}

export default class PgVectorStore extends VectorStore {
  async store(record: VectorStoreRecord, trx?: TransactionClientContract): Promise<void> {
    assertTable(record.table)
    const client: QueryClientContract = trx ?? db.connection()
    if (record.table === 'vault_file_embeddings') {
      await client.rawQuery(
        `
          INSERT INTO vault_file_embeddings (file_id, chunk_index, user_id, model, embedding)
          VALUES (?, ?, ?, ?, ?::halfvec(1024))
          ON CONFLICT (file_id, chunk_index) DO UPDATE
            SET user_id = EXCLUDED.user_id,
                model = EXCLUDED.model,
                embedding = EXCLUDED.embedding
        `,
        [
          record.recordId,
          record.chunkIndex ?? -1,
          record.ownerId,
          record.model,
          vectorLiteral(record.vector),
        ]
      )
      return
    }
    await client.rawQuery(
      `
        INSERT INTO ${record.table} (memory_id, user_id, model, embedding)
        VALUES (?, ?, ?, ?::halfvec(1024))
        ON CONFLICT (memory_id) DO UPDATE
          SET user_id = EXCLUDED.user_id,
              model = EXCLUDED.model,
              embedding = EXCLUDED.embedding
      `,
      [record.recordId, record.ownerId, record.model, vectorLiteral(record.vector)]
    )
  }

  async searchByVector(search: VectorSimilaritySearch): Promise<VectorSearchHit[]> {
    assertTable(search.table)
    const client = db.connection()
    if (search.table === 'vault_file_embeddings') {
      // Vault semantic half (K051): exact cosine over the owner's
      // live files, grouped per file (summary row and chunk rows
      // compete; the file's best score ranks it). Trashed/missing
      // files never surface.
      const result: unknown = await client.rawQuery(
        `
          SELECT ranked.file_id AS record_id, MAX(ranked.score) AS score
          FROM (
            SELECT e.file_id, 1 - (e.embedding <=> ?::halfvec(1024)) AS score
            FROM vault_file_embeddings e
            JOIN vault_files f ON f.id = e.file_id
            WHERE e.user_id = ?
              AND e.model = ?
              AND f.deleted_at IS NULL
              AND f.status = 'available'
              ${search.summaryOnly ? 'AND e.chunk_index = -1' : ''}
          ) ranked
          GROUP BY ranked.file_id
          ORDER BY score DESC
          LIMIT ?
        `,
        [vectorLiteral(search.vector), search.ownerId, search.model, search.limit]
      )
      return rowsOf(result).map((row) => ({
        recordId: String(row.record_id),
        score: Number(row.score),
      }))
    }
    const result: unknown = await client.rawQuery(
      `
        SELECT ranked.memory_id AS record_id, 1 - ranked.distance AS score
        FROM (
          SELECT e.memory_id, e.embedding <=> ?::halfvec(1024) AS distance
          FROM ${search.table} e
          JOIN memories m ON m.id = e.memory_id
          WHERE e.user_id = ?
            AND e.model = ?
            AND m.confirmed_at IS NOT NULL
          ORDER BY distance ASC
          LIMIT ?
        ) ranked
        ORDER BY ranked.distance ASC
      `,
      [vectorLiteral(search.vector), search.ownerId, search.model, search.limit]
    )
    return rowsOf(result).map((row) => ({
      recordId: String(row.record_id),
      score: Number(row.score),
    }))
  }

  async searchByKeyword(search: VectorKeywordSearch): Promise<VectorSearchHit[]> {
    assertTable(search.table)
    const client = db.connection()
    if (search.table === 'vault_file_embeddings') {
      // Vault keyword half (K051): summaries are encrypted, so the
      // keyword half matches live file NAMES (ilike over the owner's
      // rows only); the semantic half carries content meaning.
      const result: unknown = await client.rawQuery(
        `
          SELECT f.id AS record_id, 1.0 AS score
          FROM vault_files f
          WHERE f.user_id = ?
            AND f.deleted_at IS NULL
            AND f.status = 'available'
            AND f.name ILIKE '%' || ? || '%'
          ORDER BY f.created_at DESC
          LIMIT ?
        `,
        [search.ownerId, escapeLikePattern(search.query), search.limit]
      )
      return rowsOf(result).map((row) => ({
        recordId: String(row.record_id),
        score: Number(row.score),
      }))
    }
    const result: unknown = await client.rawQuery(
      `
        SELECT m.id AS record_id,
               ts_rank(m.content_tsv, plainto_tsquery('simple', ?)) AS score
        FROM memories m
        WHERE m.user_id = ?
          AND m.confirmed_at IS NOT NULL
          AND m.content_tsv @@ plainto_tsquery('simple', ?)
        ORDER BY score DESC
        LIMIT ?
      `,
      [search.query, search.ownerId, search.query, search.limit]
    )
    return rowsOf(result).map((row) => ({
      recordId: String(row.record_id),
      score: Number(row.score),
    }))
  }

  async deleteByRecord(
    table: VectorStoreTable,
    recordId: string,
    trx?: TransactionClientContract
  ): Promise<void> {
    assertTable(table)
    const client: QueryClientContract = trx ?? db.connection()
    if (table === 'vault_file_embeddings') {
      await client.rawQuery(`DELETE FROM vault_file_embeddings WHERE file_id = ?`, [recordId])
      return
    }
    await client.rawQuery(`DELETE FROM ${table} WHERE memory_id = ?`, [recordId])
  }
}
