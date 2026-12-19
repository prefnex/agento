import type { TransactionClientContract } from '@adonisjs/lucid/types/database'
import db from '@adonisjs/lucid/services/db'
import MemoryImport, {
  type MemoryImportCandidate,
  type MemoryImportStatus,
} from '#models/memory_import'

export interface CreateMemoryImportData {
  userId: string
  candidates: MemoryImportCandidate[]
  status: MemoryImportStatus
  savedCount: number
  // No expiresAt (K045-R2/SO-50): the 24h TTL is computed by the
  // DATABASE clock in the INSERT (`now() + interval '24 hours'`), so
  // app-clock skew can never shorten or extend a review window.
}

/**
 * Owns every `memory_imports` query (T204). Every read/write is scoped
 * by the mandatory `userId` via the model's `forUser` scope (IAM-12):
 * foreign ids read as missing. Expiry is evaluated on the DATABASE
 * clock everywhere (SO-50, the auth_tokens/approvals precedent):
 * `expires_at > now()` gates review/save, `expires_at <= now()` feeds
 * the sweeper. The candidates payload is wiped by the saved/cancelled
 * transitions inside the same transaction that finalizes the import,
 * and both transitions are single conditional UPDATEs — exactly one
 * concurrent caller wins (K045-R6).
 */
export default class MemoryImportRepository {
  async create(
    data: CreateMemoryImportData,
    trx?: TransactionClientContract
  ): Promise<MemoryImport> {
    const client = trx ?? db
    // node-pg sends a JS array as a Postgres array literal, which is
    // invalid jsonb input — the payload goes in as JSON text (reads
    // come back parsed by the driver).
    const result: unknown = await client.rawQuery(
      `INSERT INTO memory_imports (user_id, candidates, status, saved_count, expires_at)
       VALUES (?, ?::jsonb, ?, ?, now() + interval '24 hours')
       RETURNING id`,
      [data.userId, JSON.stringify(data.candidates), data.status, data.savedCount]
    )
    const rows: Array<Record<string, unknown>> = Array.isArray(result)
      ? (result as Array<Record<string, unknown>>)
      : ((result as { rows?: Array<Record<string, unknown>> }).rows ?? [])
    const id = rows[0]?.id as string | undefined
    const row = id ? await this.findForUser(data.userId, id, trx) : null
    if (!row) {
      throw new Error('memory_imports insert did not return a row')
    }
    return row
  }

  findForUser(
    userId: string,
    id: string,
    trx?: TransactionClientContract
  ): Promise<MemoryImport | null> {
    return MemoryImport.query({ client: trx })
      .withScopes((scope) => scope.forUser(userId))
      .where('id', id)
      .first()
  }

  /**
   * The review gate (K045-R2): owner + still in `review` + not expired
   * on the DB clock. Foreign, finalized, and expired ids all read as
   * missing — the service turns that into the existence-hiding 404.
   */
  async findReviewableForUser(
    userId: string,
    id: string,
    trx?: TransactionClientContract
  ): Promise<MemoryImport | null> {
    return MemoryImport.query({ client: trx })
      .withScopes((scope) => scope.forUser(userId))
      .where('id', id)
      .where('status', 'review')
      .whereRaw('expires_at > now()')
      .first()
  }

  /**
   * The single-winner save claim (K045-R6): ONE conditional UPDATE
   * flips review→saved (DB-clock unexpired) and wipes the candidates
   * payload atomically. Concurrent losers match zero rows once the
   * winner's transaction commits (their UPDATE blocks on the row lock
   * until then, then re-evaluates the predicate) and read as false.
   */
  async claimForSave(
    userId: string,
    id: string,
    savedCount: number,
    trx?: TransactionClientContract
  ): Promise<boolean> {
    const [updated] = await MemoryImport.query({ client: trx })
      .withScopes((scope) => scope.forUser(userId))
      .where('id', id)
      .where('status', 'review')
      .whereRaw('expires_at > now()')
      .update({ status: 'saved', savedCount, candidates: '[]' })
    return updated > 0
  }

  /** Cancel claim: review→cancelled conditional UPDATE, candidates wiped. */
  async markCancelled(
    userId: string,
    id: string,
    trx?: TransactionClientContract
  ): Promise<boolean> {
    const [updated] = await MemoryImport.query({ client: trx })
      .withScopes((scope) => scope.forUser(userId))
      .where('id', id)
      .where('status', 'review')
      .update({ status: 'cancelled', candidates: '[]' })
    return updated > 0
  }

  /** The hourly sweeper: DB-clock-expired rows (candidates included) go. */
  /** Every import row of the owner incl. candidates (K047 export). */
  async listForUser(userId: string): Promise<MemoryImport[]> {
    return MemoryImport.query()
      .withScopes((scope) => scope.forUser(userId))
      .orderBy('createdAt', 'asc')
      .exec()
  }

  /** Owner import count, candidates never read (K046 everything preview). */
  async countForUser(userId: string, trx?: TransactionClientContract): Promise<number> {
    const [row] = await MemoryImport.query({ client: trx })
      .withScopes((scope) => scope.forUser(userId))
      .count('* as total')
    return Number(row?.$extras?.total ?? 0)
  }

  /** Wipe every import row of the owner in the caller's tx (K046 everything). */
  async deleteAllForUser(userId: string, trx: TransactionClientContract): Promise<number> {
    const [deleted] = await MemoryImport.query({ client: trx })
      .withScopes((scope) => scope.forUser(userId))
      .delete()
    return deleted
  }

  async deleteExpired(trx?: TransactionClientContract): Promise<number> {
    const rows = await MemoryImport.query({ client: trx })
      .whereRaw('expires_at <= now()')
      .select('id')
    if (rows.length === 0) {
      return 0
    }
    await MemoryImport.query({ client: trx })
      .whereIn(
        'id',
        rows.map((row) => row.id)
      )
      .delete()
    return rows.length
  }
}
