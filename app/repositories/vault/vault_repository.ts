import type { TransactionClientContract } from '@adonisjs/lucid/types/database'
import { DateTime } from 'luxon'
import VaultFile, {
  type VaultFileOrigin,
  type VaultUnderstandingStatus,
  type VaultMediaKind,
} from '#models/vault_file'
import VaultFolder from '#models/vault_folder'

export interface CreateVaultFolderData {
  userId: string
  parentId: string | null
  name: string
}

export interface CreateVaultFileData {
  userId: string
  folderId: string | null
  backendId: string | null
  userKeyId: string
  name: string
  mimeType: string
  sizeBytes: number
  storageKey: string
  wrappedFileKey: Buffer
  origin: VaultFileOrigin
  draftExpiresAt: DateTime | null
}

export interface ListVaultFilesOptions {
  folderId?: string | null
  mediaKind?: VaultMediaKind | null
  origin?: VaultFileOrigin | null
  search?: string | null
  trashed?: boolean
}

/**
 * Owns every `vault_folders`/`vault_files` query (T204): every
 * user-data query is owner-scoped via the models' `forUser` scope
 * (IAM-12), so foreign ids read as missing. Live lists only ever
 * see `available` rows — `pending_upload` rows are invisible until
 * their bytes land (FS-13) — and exclude trashed rows everywhere
 * except the trash view.
 */
export default class VaultRepository {
  createFolder(data: CreateVaultFolderData, trx?: TransactionClientContract): Promise<VaultFolder> {
    return VaultFolder.create(
      { userId: data.userId, parentId: data.parentId, name: data.name },
      { client: trx }
    )
  }

  listFolders(userId: string, trx?: TransactionClientContract): Promise<VaultFolder[]> {
    return VaultFolder.query({ client: trx })
      .withScopes((scope) => scope.forUser(userId))
      .orderBy('name', 'asc')
      .exec()
  }

  findFolder(
    userId: string,
    id: string,
    trx?: TransactionClientContract
  ): Promise<VaultFolder | null> {
    return VaultFolder.query({ client: trx })
      .withScopes((scope) => scope.forUser(userId))
      .where('id', id)
      .first()
  }

  async renameFolder(
    userId: string,
    id: string,
    name: string,
    trx?: TransactionClientContract
  ): Promise<boolean> {
    const rows = await VaultFolder.query({ client: trx })
      .withScopes((scope) => scope.forUser(userId))
      .where('id', id)
      .update({ name })
    return Number(rows[0] ?? 0) === 1
  }

  async moveFolder(
    userId: string,
    id: string,
    parentId: string | null,
    trx?: TransactionClientContract
  ): Promise<boolean> {
    const rows = await VaultFolder.query({ client: trx })
      .withScopes((scope) => scope.forUser(userId))
      .where('id', id)
      .update({ parentId })
    return Number(rows[0] ?? 0) === 1
  }

  async deleteFolder(
    userId: string,
    id: string,
    trx?: TransactionClientContract
  ): Promise<boolean> {
    const rows = await VaultFolder.query({ client: trx })
      .withScopes((scope) => scope.forUser(userId))
      .where('id', id)
      .delete()
    return Number(rows[0] ?? 0) === 1
  }

  /** Direct child folders of one folder (the FS-14 folder walk). */
  listChildFolders(
    userId: string,
    parentId: string,
    trx?: TransactionClientContract
  ): Promise<VaultFolder[]> {
    return VaultFolder.query({ client: trx })
      .withScopes((scope) => scope.forUser(userId))
      .where('parent_id', parentId)
      .exec()
  }

  createFile(data: CreateVaultFileData, trx?: TransactionClientContract): Promise<VaultFile> {
    return VaultFile.create(
      {
        userId: data.userId,
        folderId: data.folderId,
        backendId: data.backendId,
        locationId: null,
        userKeyId: data.userKeyId,
        name: data.name,
        mimeType: data.mimeType,
        sizeBytes: data.sizeBytes,
        storageKey: data.storageKey,
        wrappedFileKey: data.wrappedFileKey,
        summaryEncrypted: null,
        origin: data.origin,
        status: 'pending_upload',
        draftExpiresAt: data.draftExpiresAt,
        deletedAt: null,
      },
      { client: trx }
    )
  }

  findFile(userId: string, id: string, trx?: TransactionClientContract): Promise<VaultFile | null> {
    return VaultFile.query({ client: trx })
      .withScopes((scope) => scope.forUser(userId))
      .where('id', id)
      .first()
  }

  /** One live (available, untrashed) file — the download path. */
  findLiveFile(
    userId: string,
    id: string,
    trx?: TransactionClientContract
  ): Promise<VaultFile | null> {
    return VaultFile.query({ client: trx })
      .withScopes((scope) => scope.forUser(userId))
      .where({ id, status: 'available' })
      .whereNull('deleted_at')
      .first()
  }

  listFiles(
    userId: string,
    options: ListVaultFilesOptions = {},
    trx?: TransactionClientContract
  ): Promise<VaultFile[]> {
    const query = VaultFile.query({ client: trx })
      .withScopes((scope) => scope.forUser(userId))
      .where('status', 'available')
      .orderBy('created_at', 'desc')
    if (options.trashed) {
      query.whereNotNull('deleted_at')
    } else {
      query.whereNull('deleted_at')
      if (options.folderId === 'root') {
        query.whereNull('folder_id')
      } else if (options.folderId !== undefined && options.folderId !== null) {
        query.where('folder_id', options.folderId)
      }
      if (options.mediaKind) {
        query.where('media_kind', options.mediaKind)
      }
      if (options.origin) {
        query.where('origin', options.origin)
      }
    }
    const search = options.search?.trim()
    if (search) {
      query.whereILike('name', `%${search}%`)
    }
    return query.exec()
  }

  async renameFile(
    userId: string,
    id: string,
    name: string,
    trx?: TransactionClientContract
  ): Promise<boolean> {
    const rows = await VaultFile.query({ client: trx })
      .withScopes((scope) => scope.forUser(userId))
      .where('id', id)
      .whereNull('deleted_at')
      .update({ name })
    return Number(rows[0] ?? 0) === 1
  }

  async moveFile(
    userId: string,
    id: string,
    folderId: string | null,
    trx?: TransactionClientContract
  ): Promise<boolean> {
    const rows = await VaultFile.query({ client: trx })
      .withScopes((scope) => scope.forUser(userId))
      .where('id', id)
      .whereNull('deleted_at')
      .update({ folderId })
    return Number(rows[0] ?? 0) === 1
  }

  /** Conditional flip to available, on the counted size (FS-13). */
  async markAvailable(
    userId: string,
    id: string,
    sizeBytes: number,
    trx?: TransactionClientContract
  ): Promise<boolean> {
    const rows = await VaultFile.query({ client: trx })
      .withScopes((scope) => scope.forUser(userId))
      .where({ id, status: 'pending_upload' })
      .whereNull('deleted_at')
      .update({ status: 'available', sizeBytes })
    return Number(rows[0] ?? 0) === 1
  }

  /**
   * Understanding outcome (K051): the summary ciphertext and the
   * `pending|ready|failed` marker land together, only on a live
   * available row — a trashed file mid-understanding loses silently.
   */
  async recordUnderstanding(
    userId: string,
    id: string,
    outcome: { status: VaultUnderstandingStatus; summaryEncrypted?: Buffer },
    trx?: TransactionClientContract
  ): Promise<boolean> {
    const rows = await VaultFile.query({ client: trx })
      .withScopes((scope) => scope.forUser(userId))
      .where({ id, status: 'available' })
      .whereNull('deleted_at')
      .update({
        understandingStatus: outcome.status,
        ...(outcome.summaryEncrypted !== undefined
          ? { summaryEncrypted: outcome.summaryEncrypted }
          : {}),
      })
    return Number(rows[0] ?? 0) === 1
  }

  /** Every live available file of one user (K051 deep-search backfill). */
  listAvailableForUser(userId: string, trx?: TransactionClientContract): Promise<VaultFile[]> {
    return VaultFile.query({ client: trx })
      .withScopes((scope) => scope.forUser(userId))
      .where({ status: 'available' })
      .whereNull('deleted_at')
      .orderBy('created_at', 'asc')
      .exec()
  }

  /** Live available rows by id (K051 search candidates). */
  findLiveFilesByIds(userId: string, ids: readonly string[]): Promise<VaultFile[]> {
    if (ids.length === 0) {
      return Promise.resolve([])
    }
    return VaultFile.query()
      .withScopes((scope) => scope.forUser(userId))
      .where({ status: 'available' })
      .whereNull('deleted_at')
      .whereIn('id', [...ids])
      .exec()
  }

  /** Trash (soft delete) — already-trashed loses the race (DAC-33). */
  async trashFile(userId: string, id: string, trx?: TransactionClientContract): Promise<boolean> {
    const rows = await VaultFile.query({ client: trx })
      .withScopes((scope) => scope.forUser(userId))
      .where({ id, status: 'available' })
      .whereNull('deleted_at')
      .update({ deletedAt: DateTime.now() })
    return Number(rows[0] ?? 0) === 1
  }

  async restoreFile(userId: string, id: string, trx?: TransactionClientContract): Promise<boolean> {
    const rows = await VaultFile.query({ client: trx })
      .withScopes((scope) => scope.forUser(userId))
      .where({ id, status: 'available' })
      .whereNotNull('deleted_at')
      .update({ deletedAt: null })
    return Number(rows[0] ?? 0) === 1
  }

  async deleteFileRow(
    userId: string,
    id: string,
    trx?: TransactionClientContract
  ): Promise<boolean> {
    const rows = await VaultFile.query({ client: trx })
      .withScopes((scope) => scope.forUser(userId))
      .where('id', id)
      .delete()
    return Number(rows[0] ?? 0) === 1
  }

  /** Managed usage (VLT-19): available, untrashed rows only. */
  async managedUsageBytes(userId: string, trx?: TransactionClientContract): Promise<number> {
    const row = await VaultFile.query({ client: trx })
      .withScopes((scope) => scope.forUser(userId))
      .where({ status: 'available' })
      .whereNull('deleted_at')
      .sum('size_bytes as total')
      .first()
    return Number(row?.$extras.total ?? 0)
  }

  /** Bytes already placed on one backend (FS-10 capacity math). */
  async backendUsageBytes(backendId: string, trx?: TransactionClientContract): Promise<number> {
    const row = await VaultFile.query({ client: trx })
      .where({ backendId, status: 'available' })
      .whereNull('deleted_at')
      .sum('size_bytes as total')
      .first()
    return Number(row?.$extras.total ?? 0)
  }

  /** Every storage key known to one backend (FS-14 known-set). */
  async listStorageKeysForBackend(
    backendId: string,
    trx?: TransactionClientContract
  ): Promise<string[]> {
    const rows = await VaultFile.query({ client: trx })
      .where('backend_id', backendId)
      .select('storage_key')
      .exec()
    return rows.map((row) => row.storageKey)
  }

  /** Trashed rows older than the cutoff (the 30-day purge). */
  listExpiredTrash(cutoff: DateTime, trx?: TransactionClientContract): Promise<VaultFile[]> {
    return VaultFile.query({ client: trx })
      .where('status', 'available')
      .whereNotNull('deleted_at')
      .where('deleted_at', '<', cutoff.toSQL() as string)
      .orderBy('deleted_at', 'asc')
      .exec()
  }

  /** Draft rows past their 7-day expiry (VLT-02). */
  listExpiredDrafts(now: DateTime, trx?: TransactionClientContract): Promise<VaultFile[]> {
    return VaultFile.query({ client: trx })
      .where('origin', 'draft')
      .whereNotNull('draft_expires_at')
      .where('draft_expires_at', '<', now.toSQL() as string)
      .orderBy('draft_expires_at', 'asc')
      .exec()
  }

  /** Pending uploads stuck past the cutoff (FS-13/FS-14 rollback). */
  listStuckPending(cutoff: DateTime, trx?: TransactionClientContract): Promise<VaultFile[]> {
    return VaultFile.query({ client: trx })
      .where('status', 'pending_upload')
      .where('created_at', '<', cutoff.toSQL() as string)
      .orderBy('created_at', 'asc')
      .exec()
  }

  /** Storage keys of rows with no backend (the R1 null-backend known-set). */
  async listStorageKeysWithoutBackend(trx?: TransactionClientContract): Promise<string[]> {
    const rows = await VaultFile.query({ client: trx })
      .whereNull('backend_id')
      .select('storage_key')
      .exec()
    return rows.map((row) => row.storageKey)
  }

  /** Available rows with no backend (the R1 null-backend missing scan). */
  listAvailableWithoutBackend(trx?: TransactionClientContract): Promise<VaultFile[]> {
    return VaultFile.query({ client: trx })
      .whereNull('backend_id')
      .where('status', 'available')
      .whereNull('deleted_at')
      .exec()
  }

  /** Available rows on one backend (the FS-14 missing-object scan). */
  listAvailableForBackend(
    backendId: string,
    trx?: TransactionClientContract
  ): Promise<VaultFile[]> {
    return VaultFile.query({ client: trx })
      .where({ backendId, status: 'available' })
      .whereNull('deleted_at')
      .exec()
  }
}
