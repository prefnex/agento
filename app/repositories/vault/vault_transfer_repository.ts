import db from '@adonisjs/lucid/services/db'
import type { TransactionClientContract } from '@adonisjs/lucid/types/database'
import VaultTransfer from '#models/vault_transfer'

export interface CreateVaultTransferData {
  userId: string
  fromLocationId: string | null
  toLocationId: string | null
  fileId: string | null
  filesTotal: number
  disconnectLocationId?: string | null
}

/**
 * Owns every `vault_transfers` query (T204, K050/FS-07): progress is
 * the `files_done`/`files_total` counters on the row; a resumed run
 * re-reads which files still sit in the source location (flipped
 * rows already point at the target and are skipped).
 */
export default class VaultTransferRepository {
  create(data: CreateVaultTransferData, trx?: TransactionClientContract): Promise<VaultTransfer> {
    return VaultTransfer.create(
      {
        userId: data.userId,
        fromLocationId: data.fromLocationId,
        toLocationId: data.toLocationId,
        fileId: data.fileId,
        status: 'pending',
        filesTotal: data.filesTotal,
        filesDone: 0,
        error: null,
        disconnectLocationId: data.disconnectLocationId ?? null,
      },
      { client: trx }
    )
  }

  /** Lookup by id alone (the transfer job has no actor). */
  findById(id: string, trx?: TransactionClientContract): Promise<VaultTransfer | null> {
    return VaultTransfer.query({ client: trx }).where('id', id).first()
  }

  findForUser(
    userId: string,
    id: string,
    trx?: TransactionClientContract
  ): Promise<VaultTransfer | null> {
    return VaultTransfer.query({ client: trx })
      .withScopes((scope) => scope.forUser(userId))
      .where('id', id)
      .first()
  }

  /** The user's one active transfer (pending|running), if any. */
  findActiveForUser(
    userId: string,
    trx?: TransactionClientContract
  ): Promise<VaultTransfer | null> {
    return VaultTransfer.query({ client: trx })
      .withScopes((scope) => scope.forUser(userId))
      .whereIn('status', ['pending', 'running'])
      .orderBy('created_at', 'asc')
      .first()
  }

  /** The newest transfer (the sheet's progress/resume surface). */
  listLatestForUser(
    userId: string,
    trx?: TransactionClientContract
  ): Promise<VaultTransfer | null> {
    return VaultTransfer.query({ client: trx })
      .withScopes((scope) => scope.forUser(userId))
      .orderBy('created_at', 'desc')
      .first()
  }

  listResumable(trx?: TransactionClientContract): Promise<VaultTransfer[]> {
    return VaultTransfer.query({ client: trx })
      .whereIn('status', ['pending', 'running', 'failed'])
      .orderBy('created_at', 'asc')
      .exec()
  }

  async markRunning(userId: string, id: string, trx?: TransactionClientContract): Promise<boolean> {
    const rows = await VaultTransfer.query({ client: trx })
      .withScopes((scope) => scope.forUser(userId))
      .where({ id })
      .whereIn('status', ['pending', 'failed', 'running'])
      .update({ status: 'running', error: null })
    return Number(rows[0] ?? 0) === 1
  }

  /** Atomic increment (K050-R8): `files_done = files_done + 1` in SQL. */
  async incrementDone(userId: string, id: string, trx?: TransactionClientContract): Promise<void> {
    const client = trx ?? db
    await client.rawQuery(
      'UPDATE vault_transfers SET files_done = files_done + 1 WHERE id = ? AND user_id = ?',
      [id, userId]
    )
  }

  async markDone(userId: string, id: string, trx?: TransactionClientContract): Promise<boolean> {
    const rows = await VaultTransfer.query({ client: trx })
      .withScopes((scope) => scope.forUser(userId))
      .where({ id })
      .whereIn('status', ['pending', 'running', 'failed'])
      .update({ status: 'done', error: null })
    return Number(rows[0] ?? 0) === 1
  }

  /**
   * Conditional failure stamp (K050-R8): never overwrites a `done`
   * transfer — `WHERE status <> 'done'` makes a late failure from a
   * duplicate run a no-op instead of rewriting history.
   */
  async markFailed(
    userId: string,
    id: string,
    error: string,
    trx?: TransactionClientContract
  ): Promise<boolean> {
    const rows = await VaultTransfer.query({ client: trx })
      .withScopes((scope) => scope.forUser(userId))
      .where('id', id)
      .whereNot('status', 'done')
      .update({ status: 'failed', error: error.slice(0, 500) })
    return Number(rows[0] ?? 0) === 1
  }
}
