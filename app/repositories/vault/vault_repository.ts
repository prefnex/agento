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
  locationId?: string | null
  userKeyId: string
  name: string
  mimeType: string
  sizeBytes: number
  storageKey: string
  wrappedFileKey: Buffer
  origin: VaultFileOrigin
  draftExpiresAt: DateTime | null
  /** The message a chat picture belongs to. */
  messageId?: string | null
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
        locationId: data.locationId ?? null,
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
        messageId: data.messageId ?? null,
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
      // K050: lost (`missing`) and in-flight (`transferring`) files
      // stay listed so the UI can show their honest state (VLT-16/17);
      // `pending_upload` rows stay invisible until their bytes land.
      .whereIn('status', ['available', 'missing', 'transferring'])
      .whereNot('origin', 'chat')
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
      .whereNot('origin', 'chat')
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
    // K050-Q1: lost (`missing`) files can be trashed too — trashing
    // is metadata, the bytes are already gone/unreachable.
    const rows = await VaultFile.query({ client: trx })
      .withScopes((scope) => scope.forUser(userId))
      .where('id', id)
      .whereIn('status', ['available', 'missing'])
      .whereNull('deleted_at')
      .update({ deletedAt: DateTime.now() })
    return Number(rows[0] ?? 0) === 1
  }

  async restoreFile(userId: string, id: string, trx?: TransactionClientContract): Promise<boolean> {
    const rows = await VaultFile.query({ client: trx })
      .withScopes((scope) => scope.forUser(userId))
      .where('id', id)
      .whereIn('status', ['available', 'missing'])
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

  /**
   * Managed usage (VLT-19): available, untrashed managed rows only —
   * external-location bytes never count against the managed quota.
   * Managed rows carry a `backend_id` (or, for pre-K049 legacy rows,
   * no location at all); external rows have `backend_id` null with a
   * non-null `location_id`.
   */
  async managedUsageBytes(userId: string, trx?: TransactionClientContract): Promise<number> {
    const row = await VaultFile.query({ client: trx })
      .withScopes((scope) => scope.forUser(userId))
      .where({ status: 'available' })
      .whereNull('deleted_at')
      .where((query) => {
        query.whereNotNull('backend_id').orWhereNull('location_id')
      })
      .sum('size_bytes as total')
      .first()
    return Number(row?.$extras.total ?? 0)
  }

  /** Live + lost files held by one location (disconnect counts, VLT-16). */
  listFilesForLocation(
    userId: string,
    locationId: string,
    trx?: TransactionClientContract
  ): Promise<VaultFile[]> {
    return VaultFile.query({ client: trx })
      .withScopes((scope) => scope.forUser(userId))
      .where('location_id', locationId)
      .whereIn('status', ['available', 'missing', 'transferring'])
      .whereNull('deleted_at')
      .orderBy('created_at', 'asc')
      .exec()
  }

  async countFilesForLocation(
    userId: string,
    locationId: string,
    trx?: TransactionClientContract
  ): Promise<number> {
    const row = await VaultFile.query({ client: trx })
      .withScopes((scope) => scope.forUser(userId))
      .where('location_id', locationId)
      .whereIn('status', ['available', 'missing', 'transferring'])
      .whereNot('origin', 'chat')
      .whereNull('deleted_at')
      .count('* as total')
      .first()
    return Number(row?.$extras.total ?? 0)
  }

  /** Available files in one location — the transfer source set. */
  listAvailableForLocation(
    userId: string,
    locationId: string,
    trx?: TransactionClientContract
  ): Promise<VaultFile[]> {
    return VaultFile.query({ client: trx })
      .withScopes((scope) => scope.forUser(userId))
      .where({ location_id: locationId, status: 'available' })
      .whereNot('origin', 'chat')
      .whereNull('deleted_at')
      .orderBy('created_at', 'asc')
      .exec()
  }

  /** Every available file that lives in some location (the sweep set). */
  listAvailableWithLocation(trx?: TransactionClientContract): Promise<VaultFile[]> {
    return VaultFile.query({ client: trx })
      .where({ status: 'available' })
      .whereNotNull('location_id')
      .whereNull('deleted_at')
      .orderBy('created_at', 'asc')
      .exec()
  }

  async markFilesMissingForLocation(
    userId: string,
    locationId: string,
    trx?: TransactionClientContract
  ): Promise<number> {
    const rows = await VaultFile.query({ client: trx })
      .withScopes((scope) => scope.forUser(userId))
      .where({ location_id: locationId, status: 'available' })
      .whereNull('deleted_at')
      .update({ status: 'missing' })
    return Number(rows[0] ?? 0)
  }

  async markFileMissing(
    userId: string,
    id: string,
    trx?: TransactionClientContract
  ): Promise<boolean> {
    const rows = await VaultFile.query({ client: trx })
      .withScopes((scope) => scope.forUser(userId))
      .where({ id, status: 'available' })
      .whereNull('deleted_at')
      .update({ status: 'missing' })
    return Number(rows[0] ?? 0) === 1
  }

  async markFileTransferring(
    userId: string,
    id: string,
    trx?: TransactionClientContract
  ): Promise<boolean> {
    const rows = await VaultFile.query({ client: trx })
      .withScopes((scope) => scope.forUser(userId))
      .where({ id, status: 'available' })
      .whereNull('deleted_at')
      .update({ status: 'transferring' })
    return Number(rows[0] ?? 0) === 1
  }

  /**
   * The transfer flip (FS-07): re-point a `transferring` row at its
   * verified copy in the target location and back to `available`.
   * K050-R6 cross-writer CAS: the flip only lands when the row still
   * carries the exact source triple the copy was made from
   * (status + storage_key + source location) — a concurrent rotation
   * swap that moved the row first makes this flip lose and the
   * caller restores the file instead of pointing the new wrap at
   * stale-location bytes.
   */
  async flipTransferredFile(
    userId: string,
    id: string,
    target: { locationId: string | null; backendId: string | null; storageKey: string },
    expected: { storageKey: string; locationId: string | null },
    trx?: TransactionClientContract
  ): Promise<boolean> {
    const query = VaultFile.query({ client: trx })
      .withScopes((scope) => scope.forUser(userId))
      .where({ id, status: 'transferring', storageKey: expected.storageKey })
      .whereNull('deleted_at')
    if (expected.locationId === null) {
      query.whereNull('location_id')
    } else {
      query.where('location_id', expected.locationId)
    }
    const rows = await query.update({
      status: 'available',
      locationId: target.locationId,
      backendId: target.backendId,
      storageKey: target.storageKey,
    })
    return Number(rows[0] ?? 0) === 1
  }

  /** Roll a failed transfer copy back to `available` on its source. */
  async restoreTransferringFile(
    userId: string,
    id: string,
    trx?: TransactionClientContract
  ): Promise<boolean> {
    const rows = await VaultFile.query({ client: trx })
      .withScopes((scope) => scope.forUser(userId))
      .where({ id, status: 'transferring' })
      .whereNull('deleted_at')
      .update({ status: 'available' })
    return Number(rows[0] ?? 0) === 1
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
    // K050-Q1: trashed `missing` rows purge too (row-only removal).
    return VaultFile.query({ client: trx })
      .whereIn('status', ['available', 'missing'])
      .whereNotNull('deleted_at')
      .where('deleted_at', '<', cutoff.toSQL() as string)
      .orderBy('deleted_at', 'asc')
      .exec()
  }

  /** Every storage key with a live row in one location (orphan known-set). */
  async listStorageKeysForLocation(
    locationId: string,
    trx?: TransactionClientContract
  ): Promise<string[]> {
    const rows = await VaultFile.query({ client: trx })
      .where('location_id', locationId)
      .whereNull('deleted_at')
      .select('storage_key')
      .exec()
    return rows.map((row) => row.storageKey)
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

  findChatPicture(userId: string, messageId: string): Promise<VaultFile | null> {
    return VaultFile.query()
      .withScopes((scope) => scope.forUser(userId))
      .where('message_id', messageId)
      .first()
  }

  /** Chat pictures whose message is gone. */
  listChatPicturesWithoutMessage(): Promise<VaultFile[]> {
    return VaultFile.query()
      .whereNotNull('message_id')
      .whereNotExists((message) => {
        message.from('messages').whereColumn('messages.id', 'vault_files.message_id')
      })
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

  /**
   * Storage keys of rows with no backend (the R1 null-backend
   * known-set). K050: external-location rows also have a null
   * backend but are NOT part of the managed-local known-set —
   * managed-location (and legacy location-less) rows still are.
   */
  async listStorageKeysWithoutBackend(trx?: TransactionClientContract): Promise<string[]> {
    const rows = await VaultFile.query({ client: trx })
      .leftJoin('storage_locations', 'vault_files.location_id', 'storage_locations.id')
      .whereNull('vault_files.backend_id')
      .where((query) => {
        query.whereNull('vault_files.location_id').orWhere('storage_locations.kind', 'managed')
      })
      .select('vault_files.storage_key')
      .exec()
    return rows.map((row) => row.storageKey)
  }

  /** Available rows with no backend (the R1 null-backend missing scan). */
  listAvailableWithoutBackend(trx?: TransactionClientContract): Promise<VaultFile[]> {
    return VaultFile.query({ client: trx })
      .leftJoin('storage_locations', 'vault_files.location_id', 'storage_locations.id')
      .whereNull('vault_files.backend_id')
      .where((query) => {
        query.whereNull('vault_files.location_id').orWhere('storage_locations.kind', 'managed')
      })
      .where('vault_files.status', 'available')
      .whereNull('vault_files.deleted_at')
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
