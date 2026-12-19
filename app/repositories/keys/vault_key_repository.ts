import db from '@adonisjs/lucid/services/db'
import type { TransactionClientContract } from '@adonisjs/lucid/types/database'
import { DateTime } from 'luxon'
import UserKey from '#models/user_key'
import UserSecret from '#models/user_secret'

export interface CreateVaultUserKeyData {
  userId: string
  version: number
  wrappedKey: Buffer
  nonce: Buffer
  keyProvider: string
  masterKeyRef: string | null
  status: 'active' | 'pending'
}

/**
 * One `vault_files` row as rotation/export reads it (K048 seam).
 * K049 owns the table; until it lands the table is absent and every
 * method here is only called behind {@link vaultFilesTableExists}.
 * `wrappedFileKey` is the canonical layout documented in
 * `tools/vault-unlock/README.md`: nonce (24 bytes) ‖ XChaCha20-Poly1305
 * ciphertext of the 32-byte file key.
 */
export interface VaultFileKeyRow {
  id: string
  userId: string
  userKeyId: string
  storageKey: string
  wrappedFileKey: Buffer
  /** FS-09 backend column when K049 has added it; null before then. */
  backendId: string | null
  /** K050 external location column when present; null before then. */
  locationId: string | null
  /**
   * Encrypted summary (ENC-30/40) in the canonical nonce‖ciphertext
   * layout when the column exists and is non-null; null when absent.
   */
  summaryEncrypted: Buffer | null
}

/**
 * Per-process probe cache for the K049 `vault_files` table: the table
 * is created by a migration at deploy time, so one probe per process
 * is enough (the parent-pinned seam). Tests that create/drop a stub
 * table reset it explicitly via {@link resetVaultFilesTableProbe}.
 */
let vaultFilesTableCache: boolean | null = null
const vaultFilesColumnCache = new Map<string, boolean>()

export function resetVaultFilesTableProbe(): void {
  vaultFilesTableCache = null
  vaultFilesColumnCache.clear()
}

/**
 * Live vault files only (K048-R2): trashed rows (soft delete, DAT-11)
 * and not-yet-available uploads never enter export, rotation counts,
 * or the ENC-21 pass.
 */
const LIVE_VAULT_FILE_FILTER = `deleted_at IS NULL AND status = 'available'`

function rawRows(result: unknown): Array<Record<string, unknown>> {
  if (Array.isArray(result)) {
    return result.filter(
      (entry): entry is Record<string, unknown> => entry !== null && typeof entry === 'object'
    )
  }
  if (result !== null && typeof result === 'object') {
    const rows = (result as { rows?: unknown }).rows
    if (Array.isArray(rows)) {
      return rows.filter(
        (entry): entry is Record<string, unknown> => entry !== null && typeof entry === 'object'
      )
    }
  }
  return []
}

/**
 * All `user_keys` + rotation `user_secrets` + (when present)
 * `vault_files` queries (ARC-10/11): every method is owner-scoped, so
 * a foreign user's rows never come back. The service decides what a
 * missing row means; the repository only fetches and writes.
 */
export default class VaultKeyRepository {
  async vaultFilesTableExists(): Promise<boolean> {
    if (vaultFilesTableCache !== null) {
      return vaultFilesTableCache
    }
    const result = await db.rawQuery(`SELECT to_regclass('public.vault_files') AS table_name`)
    const row = rawRows(result)[0]
    vaultFilesTableCache = row?.table_name !== null && row?.table_name !== undefined
    return vaultFilesTableCache
  }

  /**
   * Serializes user-key lifecycle transitions per user (same advisory
   * lock as K041's first-use mint): held to the end of the caller's
   * transaction, so minting, rotation start, and the final activation
   * swap can never interleave.
   */
  async lockUserKeyLifecycle(userId: string, trx: TransactionClientContract): Promise<void> {
    await trx.rawQuery('SELECT pg_advisory_xact_lock(hashtext(? || ?))', ['user_key:', userId])
  }

  findActiveUserKey(userId: string, trx?: TransactionClientContract): Promise<UserKey | null> {
    return UserKey.query({ client: trx })
      .withScopes((s) => s.forUser(userId))
      .where('status', 'active')
      .first()
  }

  findPendingUserKey(userId: string, trx?: TransactionClientContract): Promise<UserKey | null> {
    return UserKey.query({ client: trx })
      .withScopes((s) => s.forUser(userId))
      .where('status', 'pending')
      .first()
  }

  findUserKeyById(
    userId: string,
    userKeyId: string,
    trx?: TransactionClientContract
  ): Promise<UserKey | null> {
    return UserKey.query({ client: trx })
      .withScopes((s) => s.forUser(userId))
      .where('id', userKeyId)
      .first()
  }

  /** Highest key version for the user (next rotation version). */
  async maxUserKeyVersion(userId: string, trx?: TransactionClientContract): Promise<number> {
    const row = await UserKey.query({ client: trx })
      .withScopes((s) => s.forUser(userId))
      .max('version as version')
      .first()
    return row?.version ?? 0
  }

  createUserKey(data: CreateVaultUserKeyData, trx?: TransactionClientContract): Promise<UserKey> {
    return UserKey.create(
      {
        userId: data.userId,
        version: data.version,
        wrappedKey: data.wrappedKey,
        nonce: data.nonce,
        keyProvider: data.keyProvider,
        masterKeyRef: data.masterKeyRef,
        status: data.status,
      },
      { client: trx }
    )
  }

  /**
   * The rotation's final swap, inside the caller's transaction: the
   * currently active version is retired and the pending version is
   * activated, each conditional on its pre-state (DAC-33) so the
   * one-active partial unique index can never be violated and a
   * racing second swap loses instead of double-activating. Returns
   * false when either pre-state no longer holds.
   */
  async retireActiveAndActivatePending(
    userId: string,
    pendingKeyId: string,
    trx: TransactionClientContract
  ): Promise<boolean> {
    const retired = await UserKey.query({ client: trx })
      .withScopes((s) => s.forUser(userId))
      .where({ status: 'active' })
      .update({ status: 'retired' })
    if (Number(retired[0] ?? 0) !== 1) {
      return false
    }
    const activated = await UserKey.query({ client: trx })
      .withScopes((s) => s.forUser(userId))
      .where({ id: pendingKeyId, status: 'pending' })
      .update({ status: 'active' })
    return Number(activated[0] ?? 0) === 1
  }

  listSecretsNotOnKey(
    userId: string,
    keyId: string,
    limit: number,
    trx?: TransactionClientContract
  ): Promise<UserSecret[]> {
    return UserSecret.query({ client: trx })
      .withScopes((s) => s.forUser(userId))
      .whereNot('user_key_id', keyId)
      .orderBy('created_at', 'asc')
      .limit(limit)
      .exec()
  }

  async countSecretsForUser(userId: string, trx?: TransactionClientContract): Promise<number> {
    const row = await UserSecret.query({ client: trx })
      .withScopes((s) => s.forUser(userId))
      .count('* as total')
      .first()
    return Number(row?.$extras.total ?? 0)
  }

  async countSecretsOnKey(
    userId: string,
    keyId: string,
    trx?: TransactionClientContract
  ): Promise<number> {
    const row = await UserSecret.query({ client: trx })
      .withScopes((s) => s.forUser(userId))
      .where('user_key_id', keyId)
      .count('* as total')
      .first()
    return Number(row?.$extras.total ?? 0)
  }

  /**
   * Re-points one secret row at its new encryption, conditional on the
   * row still sitting on the key version it was read under (DAC-33):
   * a concurrent rotation or rotate-value wins and this write loses.
   */
  async updateSecretEncryption(
    userId: string,
    secretId: string,
    expectedUserKeyId: string,
    data: { userKeyId: string; ciphertext: Buffer; nonce: Buffer },
    trx: TransactionClientContract
  ): Promise<boolean> {
    const rows = await UserSecret.query({ client: trx })
      .withScopes((s) => s.forUser(userId))
      .where({ id: secretId, userKeyId: expectedUserKeyId })
      .update({
        userKeyId: data.userKeyId,
        ciphertext: data.ciphertext,
        nonce: data.nonce,
        rotatedAt: DateTime.now(),
      })
    return Number(rows[0] ?? 0) === 1
  }

  /**
   * Column-existence probe for the K049 columns this seam reads
   * opportunistically (`backend_id` FS-09, `summary_encrypted`
   * ENC-30): same per-process cache pattern as the table probe.
   * Only called when the table itself exists.
   */
  private async vaultFilesColumnExists(column: string): Promise<boolean> {
    const cached = vaultFilesColumnCache.get(column)
    if (cached !== undefined) {
      return cached
    }
    const result = await db.rawQuery(
      `SELECT 1 AS present FROM information_schema.columns
       WHERE table_schema = 'public' AND table_name = 'vault_files' AND column_name = ?`,
      [column]
    )
    const exists = rawRows(result).length > 0
    vaultFilesColumnCache.set(column, exists)
    return exists
  }

  private async vaultFileSelectColumns(): Promise<string> {
    const [hasBackend, hasSummary, hasLocation] = await Promise.all([
      this.vaultFilesColumnExists('backend_id'),
      this.vaultFilesColumnExists('summary_encrypted'),
      this.vaultFilesColumnExists('location_id'),
    ])
    const columns = ['id', 'user_id', 'user_key_id', 'storage_key', 'wrapped_file_key']
    if (hasBackend) {
      columns.push('backend_id')
    }
    if (hasLocation) {
      columns.push('location_id')
    }
    if (hasSummary) {
      columns.push('summary_encrypted')
    }
    return columns.join(', ')
  }

  private async queryVaultFiles(
    where: string,
    bindings: unknown[],
    orderAndLimit: string,
    trx?: TransactionClientContract
  ): Promise<VaultFileKeyRow[]> {
    const columns = await this.vaultFileSelectColumns()
    const client = trx ?? db
    const result = await client.rawQuery(
      `SELECT ${columns} FROM vault_files WHERE ${where} ${orderAndLimit}`,
      bindings
    )
    return rawRows(result).map((row) => ({
      id: row.id as string,
      userId: row.user_id as string,
      userKeyId: row.user_key_id as string,
      storageKey: row.storage_key as string,
      wrappedFileKey: Buffer.from(row.wrapped_file_key as Buffer),
      backendId: typeof row.backend_id === 'string' ? row.backend_id : null,
      locationId: typeof row.location_id === 'string' ? row.location_id : null,
      summaryEncrypted: row.summary_encrypted ? Buffer.from(row.summary_encrypted as Buffer) : null,
    }))
  }

  /**
   * One file of the owner by id (K046 file-scope erasure), or null when
   * the table is absent / the row is foreign / trashed. Probe-gated:
   * callers check {@link vaultFilesTableExists} first for the typed
   * unavailable state.
   */
  async findVaultFileForUser(userId: string, fileId: string): Promise<VaultFileKeyRow | null> {
    const rows = await this.queryVaultFiles(
      `user_id = ? AND id = ? AND ${LIVE_VAULT_FILE_FILTER}`,
      [userId, fileId],
      'LIMIT 1'
    )
    return rows[0] ?? null
  }

  /**
   * Delete the given files' rows inside the caller's transaction and
   * return their storage addresses (K046): byte deletion happens
   * AFTER the row transaction commits, through the bytes seam.
   */
  async deleteVaultFilesForUser(
    userId: string,
    fileIds: string[],
    trx: TransactionClientContract
  ): Promise<Array<{ id: string; storageKey: string; backendId: string | null }>> {
    if (fileIds.length === 0) {
      return []
    }
    const rows = await this.queryVaultFiles(
      `user_id = ? AND id = ANY(?::uuid[]) AND ${LIVE_VAULT_FILE_FILTER}`,
      [userId, `{${fileIds.join(',')}}`],
      'ORDER BY id ASC',
      trx
    )
    if (rows.length === 0) {
      return []
    }
    await trx.rawQuery(`DELETE FROM vault_files WHERE user_id = ? AND id = ANY(?::uuid[])`, [
      userId,
      `{${rows.map((row) => row.id).join(',')}}`,
    ])
    return rows.map((row) => ({ id: row.id, storageKey: row.storageKey, backendId: row.backendId }))
  }

  /** Every live vault file of the user (export bundle collection). */
  listVaultFiles(userId: string, trx?: TransactionClientContract): Promise<VaultFileKeyRow[]> {
    return this.queryVaultFiles(
      `user_id = ? AND ${LIVE_VAULT_FILE_FILTER}`,
      [userId],
      'ORDER BY created_at ASC',
      trx
    )
  }

  /**
   * One ENC-21 page (K048-R6): live files ordered by id (UUIDv7 =
   * creation order) strictly after the cursor file id.
   */
  listVaultFilesPage(
    userId: string,
    afterId: string | null,
    limit: number,
    trx?: TransactionClientContract
  ): Promise<VaultFileKeyRow[]> {
    if (afterId) {
      return this.queryVaultFiles(
        `user_id = ? AND ${LIVE_VAULT_FILE_FILTER} AND id > ?`,
        [userId, afterId, limit],
        'ORDER BY id ASC LIMIT ?',
        trx
      )
    }
    return this.queryVaultFiles(
      `user_id = ? AND ${LIVE_VAULT_FILE_FILTER}`,
      [userId, limit],
      'ORDER BY id ASC LIMIT ?',
      trx
    )
  }

  listVaultFilesNotOnKey(
    userId: string,
    keyId: string,
    limit: number,
    trx?: TransactionClientContract
  ): Promise<VaultFileKeyRow[]> {
    return this.queryVaultFiles(
      `user_id = ? AND ${LIVE_VAULT_FILE_FILTER} AND user_key_id <> ?`,
      [userId, keyId, limit],
      'ORDER BY created_at ASC LIMIT ?',
      trx
    )
  }

  async countVaultFilesForUser(userId: string, trx?: TransactionClientContract): Promise<number> {
    const client = trx ?? db
    const rows = rawRows(
      await client.rawQuery(
        `SELECT COUNT(*) AS total FROM vault_files WHERE user_id = ? AND ${LIVE_VAULT_FILE_FILTER}`,
        [userId]
      )
    )
    return Number(rows[0]?.total ?? 0)
  }

  async countVaultFilesOnKey(
    userId: string,
    keyId: string,
    trx?: TransactionClientContract
  ): Promise<number> {
    const client = trx ?? db
    const rows = rawRows(
      await client.rawQuery(
        `SELECT COUNT(*) AS total FROM vault_files
         WHERE user_id = ? AND ${LIVE_VAULT_FILE_FILTER} AND user_key_id = ?`,
        [userId, keyId]
      )
    )
    return Number(rows[0]?.total ?? 0)
  }

  /**
   * Conditional re-wrap (DAC-33), mirroring {@link updateSecretEncryption}.
   * When `summaryEncrypted` is provided (the column exists and the row
   * carried a summary), the summary is re-encrypted in this same
   * transaction (K048-Q1, ENC-30).
   */
  async updateVaultFileWrap(
    userId: string,
    fileId: string,
    expectedUserKeyId: string,
    data: { userKeyId: string; wrappedFileKey: Buffer; summaryEncrypted?: Buffer },
    trx: TransactionClientContract
  ): Promise<boolean> {
    const sets = ['user_key_id = ?', 'wrapped_file_key = ?']
    const bindings: Array<string | Buffer> = [data.userKeyId, data.wrappedFileKey]
    if (data.summaryEncrypted !== undefined) {
      sets.push('summary_encrypted = ?')
      bindings.push(data.summaryEncrypted)
    }
    bindings.push(fileId, userId, expectedUserKeyId)
    const rows = rawRows(
      await trx.rawQuery(
        `UPDATE vault_files
         SET ${sets.join(', ')}
         WHERE id = ? AND user_id = ? AND user_key_id = ?
           AND ${LIVE_VAULT_FILE_FILTER}
         RETURNING id`,
        bindings
      )
    )
    return rows.length === 1
  }

  /**
   * ENC-21's switchover: the re-encrypted bytes already sit at the new
   * storage key (verified before this transaction), so the row swap
   * is the single atomic point of truth — a crash before it leaves
   * the old bytes and old wrap intact, a crash after it leaves only
   * orphaned old bytes for K049's reconciler to sweep.
   */
  async updateVaultFileWrapAndStorage(
    userId: string,
    fileId: string,
    expectedUserKeyId: string,
    data: { userKeyId: string; wrappedFileKey: Buffer; storageKey: string },
    expected: { storageKey: string; backendId: string | null; locationId: string | null },
    trx: TransactionClientContract
  ): Promise<boolean> {
    // K050-R6 cross-writer CAS: the swap only lands when the row
    // still carries the exact (storage_key, backend_id, location_id)
    // triple this drain read — a transfer flip that landed first
    // makes the rotation lose and retry on the next drain instead
    // of pointing the fresh wrap at another writer's bytes.
    const backendPredicate = expected.backendId === null ? 'backend_id IS NULL' : 'backend_id = ?'
    // K048-era reduced schemas (unit fixtures) may lack location_id:
    // probe like the select-columns seam and omit the predicate then.
    const hasLocation = await this.vaultFilesColumnExists('location_id')
    const locationPredicate = !hasLocation
      ? null
      : expected.locationId === null
        ? 'location_id IS NULL'
        : 'location_id = ?'
    const bindings: Array<string | Buffer> = [
      data.userKeyId,
      data.wrappedFileKey,
      data.storageKey,
      fileId,
      userId,
      expectedUserKeyId,
      expected.storageKey,
    ]
    if (expected.backendId !== null) {
      bindings.push(expected.backendId)
    }
    if (hasLocation && expected.locationId !== null) {
      bindings.push(expected.locationId)
    }
    const rows = rawRows(
      await trx.rawQuery(
        `UPDATE vault_files
         SET user_key_id = ?, wrapped_file_key = ?, storage_key = ?
         WHERE id = ? AND user_id = ? AND user_key_id = ?
           AND storage_key = ?
           AND ${backendPredicate}
           ${locationPredicate ? `AND ${locationPredicate}` : ''}
           AND ${LIVE_VAULT_FILE_FILTER}
         RETURNING id`,
        bindings
      )
    )
    return rows.length === 1
  }
}
