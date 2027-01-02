import { createHash, randomBytes, randomInt, randomUUID } from 'node:crypto'
import { createWriteStream } from 'node:fs'
import { mkdir, readdir, rename, stat, unlink } from 'node:fs/promises'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { once } from 'node:events'
import { inject } from '@adonisjs/core'
import app from '@adonisjs/core/services/app'
import db from '@adonisjs/lucid/services/db'
import { Readable } from 'node:stream'
import logger from '@adonisjs/core/services/logger'
import { DateTime } from 'luxon'
import type { TransactionClientContract } from '@adonisjs/lucid/types/database'
import ResourceLimits from '#contracts/extensions/resource_limits'
import ResourcePolicy, {
  policyAllowsFeature,
  tightestLimit,
} from '#contracts/extensions/resource_policy'
import type VaultFile from '#models/vault_file'
import type VaultFolder from '#models/vault_folder'
import type { VaultFileOrigin, VaultMediaKind } from '#models/vault_file'
import VaultRepository, { type ListVaultFilesOptions } from '#repositories/vault/vault_repository'
import StorageBackendRepository from '#repositories/vault/storage_backend_repository'
import ActivityService from '#services/activity/activity_service'
import AuthTokenService from '#services/account/auth_token_service'
import InstanceSettingStoreService from '#services/settings/instance_setting_store_service'
import OutboxService from '#services/queue/outbox_service'
import VaultKeyService, {
  decryptVaultStream,
  encryptVaultStream,
  unwrapFileKey,
  wrapFileKey,
} from '#services/keys/vault_key_service'
import StorageLocationRepository from '#repositories/vault/storage_location_repository'
import SpaceReferenceService from '#services/spaces/space_reference_service'
import type { StorageBackend } from '#contracts/storage_backend'
import StorageLocationUnavailableException from '#exceptions/vault/storage_location_unavailable_exception'
import StorageBackendResolver from '#services/vault/storage_backend_resolver'
import { StoreZipWriter } from '#services/vault/store_zip_writer'
import type { Actor } from '#services/actor'
import VaultFileNotFoundException from '#exceptions/vault/vault_file_not_found_exception'
import VaultFolderNotFoundException from '#exceptions/vault/vault_folder_not_found_exception'
import VaultQuotaExceededException from '#exceptions/vault/vault_quota_exceeded_exception'
import VaultFileTooLargeException from '#exceptions/vault/vault_file_too_large_exception'
import VaultNoBackendAvailableException from '#exceptions/vault/vault_no_backend_available_exception'
import VaultInvalidOperationException from '#exceptions/vault/vault_invalid_operation_exception'
import InvalidAuthTokenException from '#exceptions/account/invalid_auth_token_exception'

/** Job name registered by `app/jobs/vault/download_all_job.ts`. */
export const VAULT_DOWNLOAD_ALL_JOB_NAME = 'vault.downloadAll'

/** Job name registered by `app/jobs/vault/file_understanding_job.ts` (K051). */
export const VAULT_FILE_UNDERSTANDING_JOB_NAME = 'vault.file.understand'

/** CPU extraction leg queued by upload (K051 R4); summary leg follows on background. */
export const VAULT_FILE_EXTRACT_JOB_NAME = 'vault.file.extract'

/** Instance setting holding the per-file cap (`{ bytes }`, VLT-07). */
export const VAULT_MAX_FILE_SIZE_SETTING_KEY = 'vault_max_file_size_bytes'
/** Instance setting holding the managed-quota cap (`{ bytes }`, K049). */
export const VAULT_MANAGED_QUOTA_SETTING_KEY = 'vault_managed_quota_bytes'
/** Instance setting holding the chosen primary managed backend (`{ backendId }`, K183, FS-11). */
export const VAULT_PRIMARY_BACKEND_SETTING_KEY = 'vault_primary_backend_id'
/** Default per-file cap when the setting row is absent (100 MiB). */
export const DEFAULT_VAULT_MAX_FILE_SIZE_BYTES = 100 * 1024 * 1024

const FILE_KEY_BYTES = 32
const TRASH_RETENTION_DAYS = 30
const DRAFT_RETENTION_DAYS = 7
const PENDING_STUCK_AFTER_MS = 60 * 60 * 1000
const ORPHAN_MIN_AGE_MS = 60 * 60 * 1000
const DOWNLOAD_ALL_TOKEN_TTL_MINUTES = 60
const DOWNLOAD_ALL_PURPOSE = 'vault_download_all' as const

export interface VaultFileResource {
  id: string
  folderId: string | null
  backendId: string | null
  /**
   * K050 row semantics: managed files carry `backendId` + the managed
   * `locationId`; external files carry `backendId` null + their
   * external `locationId`. Legacy rows may carry neither pointer.
   */
  locationId: string | null
  name: string
  mimeType: string
  mediaKind: string | null
  sizeBytes: number
  origin: string
  status: string
  /** K051 FIL-22 pipeline state; the UI shows pending/failed honestly. */
  understandingStatus: string
  deletedAt: string | null
  createdAt: string
}

/** Decrypted bytes source for worker consumers (K051 understanding). */
export interface VaultDecryptedSource {
  id: string
  name: string
  mimeType: string
  userKeyId: string
  stream: AsyncIterable<Uint8Array>
}

export interface VaultFolderResource {
  id: string
  parentId: string | null
  name: string
  createdAt: string
}

export interface UploadVaultFileInput {
  name: string
  mimeType: string
  declaredSizeBytes: number
  source: AsyncIterable<Uint8Array>
  folderId?: string | null
  origin?: VaultFileOrigin
}

export interface ListVaultFilesInput {
  folderId?: string | null
  mediaKind?: VaultMediaKind | null
  origin?: VaultFileOrigin | null
  search?: string | null
  trashed?: boolean
}

export interface VaultOpenedFile {
  file: VaultFileResource
  stream: AsyncIterable<Uint8Array>
}

function iso(value: DateTime): string {
  return value.toISO() ?? value.toJSDate().toISOString()
}

function toFileResource(file: VaultFile): VaultFileResource {
  return {
    id: file.id,
    folderId: file.folderId,
    backendId: file.backendId,
    locationId: file.locationId,
    name: file.name,
    mimeType: file.mimeType,
    mediaKind: file.mediaKind,
    sizeBytes: Number(file.sizeBytes),
    origin: file.origin,
    status: file.status,
    understandingStatus: file.understandingStatus ?? 'pending',
    deletedAt: file.deletedAt ? iso(file.deletedAt) : null,
    createdAt: iso(file.createdAt),
  }
}

function toFolderResource(folder: VaultFolder): VaultFolderResource {
  return {
    id: folder.id,
    parentId: folder.parentId,
    name: folder.name,
    createdAt: iso(folder.createdAt),
  }
}

function downloadsDir(): string {
  return join(fileURLToPath(app.appRoot), 'storage', 'vault-downloads')
}

function archiveKeyForToken(rawToken: string): string {
  return createHash('sha256').update(rawToken).digest('hex')
}

/**
 * The encrypted file vault (K049, P007/T202/T600): one vault per
 * user, folders and files with streaming per-file encryption before
 * any byte leaves for a managed backend (FS-04, ENC-11/12/14).
 * Retrieval is by file id only — callers never know the location
 * (VLT-13). Every decrypt path writes a metadata-only activity
 * entry (download; download-all request; support-open below).
 */
@inject()
export default class VaultService {
  constructor(
    private vault: VaultRepository,
    private backends: StorageBackendRepository,
    private resolver: StorageBackendResolver,
    private vaultKeys: VaultKeyService,
    private settings: InstanceSettingStoreService,
    private resourceLimits: ResourceLimits,
    private resourcePolicy: ResourcePolicy,
    private activity: ActivityService,
    private outbox: OutboxService,
    private authTokens: AuthTokenService,
    private locations: StorageLocationRepository,
    private spaceReferences: SpaceReferenceService
  ) {}

  /**
   * The managed location for this user, lazily created on first
   * vault use (K050): existing users need no backfill migration —
   * their next upload/list creates the row.
   */
  async ensureManagedLocation(userId: string) {
    return this.locations.ensureManaged(userId)
  }

  /**
   * The location new uploads go to (VLT-12): the user's default,
   * falling back to the managed location. Switching the default
   * affects only files uploaded afterwards — retrieval is always
   * by file id (VLT-13).
   */
  async defaultLocationFor(userId: string) {
    return (await this.locations.findDefault(userId)) ?? (await this.ensureManagedLocation(userId))
  }

  /**
   * The physical backend serving one file (VLT-13): external files
   * resolve by location first; managed files by their `backend_id`;
   * legacy null-backend rows by the default local backend. Throws
   * the typed unavailable error when the file's location is gone or
   * not `available` — the VLT-18 contract.
   */
  async backendForFile(file: VaultFile): Promise<StorageBackend> {
    if (file.locationId) {
      const location = await this.locations.findById(file.locationId)
      if (!location) {
        throw new StorageLocationUnavailableException()
      }
      if (location.kind === 'google_drive') {
        if (location.status !== 'available') {
          throw new StorageLocationUnavailableException()
        }
        return this.resolver.resolveForLocation(location)
      }
      if (file.backendId) {
        return this.resolver.resolveById(file.backendId)
      }
      return this.resolver.defaultLocalBackend()
    }
    if (file.backendId) {
      return this.resolver.resolveById(file.backendId)
    }
    return this.resolver.defaultLocalBackend()
  }

  /**
   * The per-file cap: the instance cap (or its 100 MiB default)
   * tightened by the actor's policy cap when an actor is given
   * (K150, EXT-14). The no-actor form keeps the instance reading
   * the admin settings screens use.
   */
  async maxFileSizeBytes(actor?: Actor): Promise<number> {
    const row = await this.settings.read(VAULT_MAX_FILE_SIZE_SETTING_KEY)
    const bytes = row?.value.bytes
    const instanceCap =
      typeof bytes === 'number' && Number.isFinite(bytes) && bytes > 0
        ? Math.floor(bytes)
        : DEFAULT_VAULT_MAX_FILE_SIZE_BYTES
    if (!actor) {
      return instanceCap
    }
    const policy = await this.resourcePolicy.forActor(actor)
    return tightestLimit(instanceCap, policy.maxFileSizeBytes) ?? instanceCap
  }

  /**
   * Managed usage + quota in one read (the §3.9 usage meter): the
   * hosted quota is the tightest of `ResourceLimits.maxStorageBytes`
   * (EXT-04) and the actor's policy hosted cap (K150, EXT-14).
   * External (personal-drive) bytes never enter `usedBytes`.
   */
  async usageFor(actor: Actor): Promise<{ usedBytes: number; quotaBytes: number | null }> {
    const [limits, policy] = await Promise.all([
      this.resourceLimits.forActor(actor),
      this.resourcePolicy.forActor(actor),
    ])
    return {
      usedBytes: await this.vault.managedUsageBytes(actor.userId),
      quotaBytes: tightestLimit(limits.maxStorageBytes, policy.maxHostedStorageBytes),
    }
  }

  /** K150: a policy without the files feature refuses new uploads (reads stay open). */
  private async assertUploadAllowed(actor: Actor, declaredSizeBytes: number): Promise<void> {
    const policy = await this.resourcePolicy.forActor(actor)
    if (!policyAllowsFeature(policy, 'files')) {
      try {
        await db.transaction(async (trx) => {
          await this.activity.append(
            actor,
            {
              action: 'vault_file.upload_refused',
              decisionSource: actor.via === 'job' ? 'automatic' : 'user',
              result: 'rejected',
              service: 'vault',
              params: { reason: 'feature_disabled', sizeBytes: declaredSizeBytes },
            },
            trx
          )
        })
      } catch (error) {
        logger
          .use('app')
          .warn(
            { errName: error instanceof Error ? error.name : 'UnknownError' },
            'Vault refusal activity failed'
          )
      }
      throw new VaultInvalidOperationException('File uploads are not available for this account.')
    }
  }

  async currentBackendName(): Promise<string | null> {
    const active = await this.backends.listActive()
    if (active.length > 0) {
      return active[0].name
    }
    const all = await this.backends.listAll()
    return all[0]?.name ?? null
  }

  /**
   * FS-13 upload: caps and quota are checked from the declared size
   * BEFORE anything streams (VLT-07); the row lands as
   * `pending_upload`, ciphertext streams to the chosen backend,
   * and only then does the row flip `available` with the counted
   * size. A failed stream rolls bytes and row back.
   */
  async upload(actor: Actor, input: UploadVaultFileInput): Promise<VaultFileResource> {
    const folderId = input.folderId ?? null
    if (folderId) {
      const folder = await this.vault.findFolder(actor.userId, folderId)
      if (!folder) {
        throw new VaultFolderNotFoundException()
      }
    }

    await this.assertUploadAllowed(actor, input.declaredSizeBytes)
    const maxFileSize = await this.maxFileSizeBytes(actor)
    if (input.declaredSizeBytes > maxFileSize) {
      throw new VaultFileTooLargeException()
    }

    // K050/VLT-12: new uploads go to the DEFAULT location. Managed
    // defaults keep the FS-10 backend pick + quota gate; external
    // defaults skip the managed quota (VLT-19) and stream ciphertext
    // to the Drive backend under `backend_id` null + `location_id`.
    const targetLocation = await this.defaultLocationFor(actor.userId)
    const managedTarget = targetLocation.kind === 'managed'
    if (managedTarget) {
      const { usedBytes, quotaBytes } = await this.usageFor(actor)
      if (quotaBytes !== null && usedBytes + input.declaredSizeBytes > quotaBytes) {
        throw new VaultQuotaExceededException()
      }
    }
    if (targetLocation.status !== 'available') {
      throw new StorageLocationUnavailableException()
    }

    const backend = managedTarget ? await this.pickBackend(input.declaredSizeBytes) : null
    const resolved = backend
      ? await this.resolver.resolve(backend)
      : await this.resolver.resolveForLocation(targetLocation)
    const { keyId, rawKey } = await this.vaultKeys.activeKeyForUpload(actor.userId)
    const fileKey = new Uint8Array(randomBytes(FILE_KEY_BYTES))
    const storageKey = randomBytes(18).toString('hex')
    const wrappedFileKey = await wrapFileKey(rawKey, fileKey)
    const origin = input.origin ?? 'user'
    const draftExpiresAt =
      origin === 'draft' ? DateTime.now().plus({ days: DRAFT_RETENTION_DAYS }) : null

    const row = await this.vault.createFile({
      userId: actor.userId,
      folderId,
      backendId: backend?.id ?? null,
      locationId: targetLocation.id,
      userKeyId: keyId,
      name: input.name,
      mimeType: input.mimeType,
      sizeBytes: input.declaredSizeBytes,
      storageKey,
      wrappedFileKey,
      origin,
      draftExpiresAt,
    })

    let counted = 0
    const counting = async function* (): AsyncGenerator<Uint8Array> {
      for await (const chunk of input.source) {
        counted += chunk.length
        if (counted > maxFileSize) {
          throw new VaultFileTooLargeException()
        }
        yield chunk
      }
    }

    try {
      await resolved.putStream(storageKey, encryptVaultStream(fileKey, counting()))
    } catch (error) {
      await resolved.delete(storageKey).catch(() => undefined)
      await this.vault.deleteFileRow(actor.userId, row.id).catch(() => undefined)
      throw error
    }

    const flipped = await db.transaction(async (trx) => {
      const ok = await this.vault.markAvailable(actor.userId, row.id, counted, trx)
      if (ok) {
        await this.activity.append(
          actor,
          {
            action: 'vault_file.uploaded',
            decisionSource: actor.via === 'job' ? 'automatic' : 'user',
            result: 'success',
            service: 'vault',
            params: { fileId: row.id, fileName: input.name, sizeBytes: counted },
          },
          trx
        )
        // K051 FIL-22: understanding rides the same transaction as
        // the flip (outbox, QL-20) — drafts are understood only once
        // promoted to a real origin, so they skip the enqueue.
        if (origin !== 'draft') {
          await this.outbox.add(
            actor.userId,
            VAULT_FILE_EXTRACT_JOB_NAME,
            { userId: actor.userId, fileId: row.id },
            trx,
            { attempts: 2, jobId: `vault-extract-${row.id}` }
          )
        }
      }
      return ok
    })
    if (!flipped) {
      await resolved.delete(storageKey).catch(() => undefined)
      throw new VaultInvalidOperationException('The upload could not be completed.')
    }

    const saved = await this.vault.findFile(actor.userId, row.id)
    return toFileResource(saved ?? row)
  }

  /** Subtree listing for the §3.9 sub-sidebar (flat; the page nests). */
  /**
   * Keeps the picture of a message, encrypted as any vault file but not shown in
   * the vault, and only for as long as the message (FIL-23). Null when there is no
   * room for it: the chat then has its name.
   */
  async keepChatPicture(
    userId: string,
    messageId: string,
    { name, mimeType, bytes }: { name: string; mimeType: string; bytes: Buffer }
  ): Promise<string | null> {
    const kept = await this.vault.findChatPicture(userId, messageId)
    if (kept) {
      return kept.status === 'available' ? kept.id : null
    }
    const { usedBytes, quotaBytes } = await this.usageFor({ userId, via: 'job' })
    if (quotaBytes !== null && usedBytes + bytes.length > quotaBytes) {
      return null
    }
    if (bytes.length > (await this.maxFileSizeBytes({ userId, via: 'job' }))) {
      return null
    }
    // Always with us: the user's own Drive gets only what they put in the vault.
    const location = await this.ensureManagedLocation(userId)
    const backend = await this.pickBackend(bytes.length)
    const store = await this.resolver.resolve(backend)
    const { keyId, rawKey } = await this.vaultKeys.activeKeyForUpload(userId)
    const fileKey = new Uint8Array(randomBytes(FILE_KEY_BYTES))
    const storageKey = randomBytes(18).toString('hex')
    const row = await this.vault.createFile({
      userId,
      folderId: null,
      backendId: backend.id,
      locationId: location.id,
      userKeyId: keyId,
      name,
      mimeType,
      sizeBytes: bytes.length,
      storageKey,
      wrappedFileKey: await wrapFileKey(rawKey, fileKey),
      origin: 'chat',
      draftExpiresAt: null,
      messageId,
    })
    try {
      await store.putStream(storageKey, encryptVaultStream(fileKey, Readable.from([bytes])))
    } catch (error) {
      await store.delete(storageKey).catch(() => undefined)
      await this.vault.deleteFileRow(userId, row.id).catch(() => undefined)
      throw error
    }
    return (await this.vault.markAvailable(userId, row.id, bytes.length)) ? row.id : null
  }

  /** Bytes first, then the row, so a failed delete is tried again. */
  async purgeChatPictures(): Promise<number> {
    let purged = 0
    for (const file of await this.vault.listChatPicturesWithoutMessage()) {
      try {
        const store = await this.backendForFile(file)
        await store.delete(file.storageKey)
      } catch (error) {
        logger
          .use('app')
          .warn({ fileId: file.id, err: error }, 'Chat picture byte delete failed; row kept')
        continue
      }
      if (await this.vault.deleteFileRow(file.userId, file.id)) {
        purged++
      }
    }
    return purged
  }

  async listFolders(actor: Actor): Promise<VaultFolderResource[]> {
    const folders = await this.vault.listFolders(actor.userId)
    return folders.map(toFolderResource)
  }

  async createFolder(
    actor: Actor,
    input: { name: string; parentId?: string | null }
  ): Promise<VaultFolderResource> {
    const parentId = input.parentId ?? null
    if (parentId) {
      const parent = await this.vault.findFolder(actor.userId, parentId)
      if (!parent) {
        throw new VaultFolderNotFoundException()
      }
    }
    const folder = await this.vault.createFolder({
      userId: actor.userId,
      parentId,
      name: input.name,
    })
    return toFolderResource(folder)
  }

  async renameFolder(actor: Actor, folderId: string, name: string): Promise<void> {
    if (!(await this.vault.renameFolder(actor.userId, folderId, name))) {
      throw new VaultFolderNotFoundException()
    }
  }

  async moveFolder(actor: Actor, folderId: string, parentId: string | null): Promise<void> {
    const folder = await this.vault.findFolder(actor.userId, folderId)
    if (!folder) {
      throw new VaultFolderNotFoundException()
    }
    if (parentId) {
      const parent = await this.vault.findFolder(actor.userId, parentId)
      if (!parent) {
        throw new VaultFolderNotFoundException()
      }
      // Cycle guard: the target must not be the folder or a descendant.
      let cursor: string | null = parentId
      while (cursor) {
        if (cursor === folderId) {
          throw new VaultInvalidOperationException('A folder cannot move into itself.')
        }
        const next = await this.vault.findFolder(actor.userId, cursor)
        cursor = next?.parentId ?? null
      }
    }
    await this.vault.moveFolder(actor.userId, folderId, parentId)
  }

  /** Trash every contained live file, then delete the folder subtree. */
  async deleteFolder(actor: Actor, folderId: string): Promise<void> {
    const root = await this.vault.findFolder(actor.userId, folderId)
    if (!root) {
      throw new VaultFolderNotFoundException()
    }
    const subtree: string[] = []
    const queue = [folderId]
    while (queue.length > 0) {
      const current = queue.shift() as string
      subtree.push(current)
      const children = await this.vault.listChildFolders(actor.userId, current)
      queue.push(...children.map((child) => child.id))
    }

    await db.transaction(async (trx) => {
      for (const id of subtree) {
        const files = await this.vault.listFiles(actor.userId, { folderId: id }, trx)
        for (const file of files) {
          if (await this.vault.trashFile(actor.userId, file.id, trx)) {
            await this.activity.append(
              actor,
              {
                action: 'vault_file.trashed',
                decisionSource: 'user',
                result: 'success',
                service: 'vault',
                params: { fileId: file.id, fileName: file.name },
              },
              trx
            )
          }
        }
      }
      for (const id of [...subtree].reverse()) {
        await this.vault.deleteFolder(actor.userId, id, trx)
      }
    })
  }

  async listFiles(actor: Actor, options: ListVaultFilesInput = {}): Promise<VaultFileResource[]> {
    const files = await this.vault.listFiles(actor.userId, {
      folderId: options.folderId ?? null,
      mediaKind: options.mediaKind ?? null,
      origin: options.origin ?? null,
      search: options.search ?? null,
      trashed: options.trashed ?? false,
    } satisfies ListVaultFilesOptions)
    return files.map(toFileResource)
  }

  async getFile(actor: Actor, fileId: string): Promise<VaultFileResource> {
    const file = await this.requireAvailableFile(actor.userId, fileId)
    return toFileResource(file)
  }

  /**
   * Metadata-only read for another module's grouping check (K069
   * spaces, OVR-24): the owner's file row by id, or null for
   * foreign/unknown ids. Trashed rows still read (the row exists and
   * is restorable); never decrypts, never returns bytes or keys.
   */
  async findFileForUser(
    userId: string,
    fileId: string,
    trx?: TransactionClientContract
  ): Promise<VaultFileResource | null> {
    const file = await this.vault.findFile(userId, fileId, trx)
    return file ? toFileResource(file) : null
  }

  async renameFile(actor: Actor, fileId: string, name: string): Promise<void> {
    if (!(await this.vault.renameFile(actor.userId, fileId, name))) {
      throw new VaultFileNotFoundException()
    }
  }

  async moveFile(actor: Actor, fileId: string, folderId: string | null): Promise<void> {
    if (folderId) {
      const folder = await this.vault.findFolder(actor.userId, folderId)
      if (!folder) {
        throw new VaultFolderNotFoundException()
      }
    }
    if (!(await this.vault.moveFile(actor.userId, fileId, folderId))) {
      throw new VaultFileNotFoundException()
    }
  }

  async trashFile(actor: Actor, fileId: string): Promise<void> {
    await db.transaction(async (trx) => {
      // K050-Q1: `missing` files trash too — findFile (not the
      // available-only live finder) + the repository condition.
      const file = await this.vault.findFile(actor.userId, fileId, trx)
      if (
        !file ||
        file.deletedAt ||
        (file.status !== 'available' && file.status !== 'missing') ||
        !(await this.vault.trashFile(actor.userId, fileId, trx))
      ) {
        throw new VaultFileNotFoundException()
      }
      await this.activity.append(
        actor,
        {
          action: 'vault_file.trashed',
          decisionSource: 'user',
          result: 'success',
          service: 'vault',
          params: { fileId: file.id, fileName: file.name },
        },
        trx
      )
    })
  }

  async restoreFile(actor: Actor, fileId: string): Promise<void> {
    await db.transaction(async (trx) => {
      if (!(await this.vault.restoreFile(actor.userId, fileId, trx))) {
        throw new VaultFileNotFoundException()
      }
      await this.activity.append(
        actor,
        {
          action: 'vault_file.restored',
          decisionSource: 'user',
          result: 'success',
          service: 'vault',
          params: { fileId },
        },
        trx
      )
    })
  }

  /** Owner download (VLT-13): decrypt-on-read stream + activity. */
  async download(actor: Actor, fileId: string): Promise<VaultOpenedFile> {
    const file = await this.requireLiveFile(actor.userId, fileId)
    await db.transaction(async (trx) => {
      await this.activity.append(
        actor,
        {
          action: 'vault_file.downloaded',
          decisionSource: 'user',
          result: 'success',
          service: 'vault',
          params: { fileId: file.id, fileName: file.name, sizeBytes: Number(file.sizeBytes) },
        },
        trx
      )
    })
    return { file: toFileResource(file), stream: await this.decryptStream(file) }
  }

  /**
   * Worker decrypt source (K051): owner-scoped decrypted stream for
   * the understanding pipeline. No activity entry — the job writes
   * its own understanding completed/failed record; the interactive
   * download path above keeps its VLT-13 entry.
   */
  async decryptStreamForUser(userId: string, fileId: string): Promise<VaultDecryptedSource> {
    const file = await this.requireAvailableFile(userId, fileId)
    return {
      id: file.id,
      name: file.name,
      mimeType: file.mimeType,
      userKeyId: file.userKeyId,
      stream: await this.decryptStream(file),
    }
  }

  /** Inline image preview (§3.9 sheet): image mime only, no activity. */
  async preview(actor: Actor, fileId: string): Promise<VaultOpenedFile> {
    const file = await this.requireLiveFile(actor.userId, fileId)
    if (!file.mimeType.startsWith('image/')) {
      throw new VaultFileNotFoundException()
    }
    return { file: toFileResource(file), stream: await this.decryptStream(file) }
  }

  /**
   * VLT-05 support-open: an instance admin decrypts one file for one
   * download, with a mandatory reason recorded in the owner's
   * user-visible activity log. The admin gate itself is the route
   * middleware (`middleware.admin()`); the reason is re-checked here.
   */
  async openForSupport(
    adminActor: Actor,
    targetUserId: string,
    fileId: string,
    reason: string
  ): Promise<VaultOpenedFile> {
    const trimmed = reason.trim()
    if (!trimmed) {
      throw new VaultInvalidOperationException('A reason is required to open a file for support.')
    }
    const file = await this.requireLiveFile(targetUserId, fileId)
    await db.transaction(async (trx) => {
      await this.activity.append(
        { userId: targetUserId, via: 'admin' },
        {
          action: 'vault_file.support_opened',
          // K049-R12: 'instance_admin' decision source (CHECK widened
          // by migration 179786) — the owner sees an admin opened it.
          decisionSource: 'instance_admin',
          result: 'success',
          service: 'vault',
          params: {
            fileId: file.id,
            fileName: file.name,
            reason: trimmed.slice(0, 200),
            adminId: adminActor.userId,
          },
        },
        trx
      )
    })
    return { file: toFileResource(file), stream: await this.decryptStream(file) }
  }

  /**
   * VLT-24 download-all, request half: a single-use token (60 min)
   * plus the queued zip build in the same transaction (DAC-22).
   */
  async requestDownloadAll(actor: Actor): Promise<{ token: string; expiresAt: DateTime }> {
    const issued = await this.authTokens.issue({
      userId: actor.userId,
      purpose: DOWNLOAD_ALL_PURPOSE,
      ttlMinutes: DOWNLOAD_ALL_TOKEN_TTL_MINUTES,
      invalidatePrevious: true,
    })
    await db.transaction(async (trx) => {
      await this.outbox.add(
        actor.userId,
        VAULT_DOWNLOAD_ALL_JOB_NAME,
        { userId: actor.userId, archiveKey: archiveKeyForToken(issued.rawToken) },
        trx
      )
      await this.activity.append(
        actor,
        {
          action: 'vault_file.download_all_requested',
          decisionSource: 'user',
          result: 'success',
          service: 'vault',
          params: {},
        },
        trx
      )
    })
    return { token: issued.rawToken, expiresAt: issued.expiresAt }
  }

  async downloadAllStatus(
    actor: Actor,
    rawToken: string
  ): Promise<'pending' | 'ready' | 'expired'> {
    if (!(await this.authTokens.peekValid(rawToken, DOWNLOAD_ALL_PURPOSE, actor.userId))) {
      return 'expired'
    }
    try {
      await stat(join(downloadsDir(), `${archiveKeyForToken(rawToken)}.zip`))
      return 'ready'
    } catch {
      return 'pending'
    }
  }

  /**
   * VLT-24 download-all, consume half: the single-use token burns
   * here; a second consume (or an unknown/expired token) is a 404.
   * The caller deletes the temp zip once the stream finishes.
   */
  async consumeDownloadAll(
    actor: Actor,
    rawToken: string
  ): Promise<{ path: string; archiveKey: string }> {
    const archiveKey = archiveKeyForToken(rawToken)
    const path = join(downloadsDir(), `${archiveKey}.zip`)
    if (!(await this.authTokens.peekValid(rawToken, DOWNLOAD_ALL_PURPOSE, actor.userId))) {
      throw new VaultFileNotFoundException()
    }
    try {
      await this.authTokens.consume(rawToken, DOWNLOAD_ALL_PURPOSE)
    } catch (error) {
      if (error instanceof InvalidAuthTokenException) {
        throw new VaultFileNotFoundException()
      }
      throw error
    }
    try {
      await stat(path)
    } catch {
      throw new VaultFileNotFoundException()
    }
    await db
      .transaction(async (trx) => {
        await this.activity.append(
          actor,
          {
            action: 'vault_file.download_all_downloaded',
            decisionSource: 'user',
            result: 'success',
            service: 'vault',
            params: {},
          },
          trx
        )
      })
      .catch(() => undefined)
    return { path, archiveKey }
  }

  deleteArchiveFile(archiveKey: string): Promise<void> {
    return unlink(join(downloadsDir(), `${archiveKey}.zip`)).catch(() => undefined)
  }

  /**
   * VLT-24 queued half (`vault.downloadAll`): stream every live file
   * decrypted into the temp zip. Missing objects are skipped and
   * logged — one broken file never sinks the whole archive.
   *
   * K049-R13: the temp zip lives on this server's local disk, so
   * download-all is bounded to FS-11 single-server local mode — on
   * multi-server managed storage (S3/R2) the temp file must move to
   * a shared scratch store instead.
   */
  async buildDownloadAll(userId: string, archiveKey: string): Promise<number> {
    const files = await this.vault.listFiles(userId)
    const dir = downloadsDir()
    await mkdir(dir, { recursive: true })
    const tempPath = join(dir, `${archiveKey}.zip.tmp-${randomUUID()}`)
    const finalPath = join(dir, `${archiveKey}.zip`)
    const stream = createWriteStream(tempPath)
    const {
      promise: finished,
      resolve: resolveFinished,
      reject: rejectFinished,
    } = Promise.withResolvers<void>()
    stream.once('finish', resolveFinished)
    stream.once('error', rejectFinished)
    finished.catch(() => undefined)

    const writer = new StoreZipWriter(async (chunk) => {
      if (!stream.write(chunk)) {
        await Promise.race([once(stream, 'drain'), finished])
      }
    })

    let built = 0
    try {
      for (const file of files) {
        try {
          await writer.addEntry({
            name: file.name,
            source: await this.decryptStream(file),
          })
          built++
        } catch (error) {
          logger
            .use('app')
            .warn({ fileId: file.id, err: error }, 'Vault download-all skipped a file')
        }
      }
      await writer.finish()
      stream.end()
      await finished
      await rename(tempPath, finalPath)
    } catch (error) {
      stream.destroy()
      await unlink(tempPath).catch(() => undefined)
      throw error
    }
    return built
  }

  /**
   * Trash purge (30 days) + draft purge (7 days, VLT-02): bytes
   * first, then the row (FS-13 reverse order). A byte-delete
   * failure keeps the row for the next run.
   */
  async purgeExpired(): Promise<{ trashed: number; drafts: number }> {
    const now = DateTime.now()
    const trashCutoff = now.minus({ days: TRASH_RETENTION_DAYS })
    const expiredTrash = await this.vault.listExpiredTrash(trashCutoff)
    const expiredDrafts = await this.vault.listExpiredDrafts(now)

    let trashed = 0
    for (const file of expiredTrash) {
      if (await this.purgeOne(file, 'vault_file.purged')) {
        trashed++
      }
    }
    let drafts = 0
    for (const file of expiredDrafts) {
      if (await this.purgeOne(file, 'vault_file.draft_purged')) {
        drafts++
      }
    }
    return { trashed, drafts }
  }

  /**
   * FS-14 orphan reconciler: stuck pending uploads roll back
   * (bytes, then row); backend objects without rows older than an
   * hour are deleted (younger ones may be an in-flight ENC-21 swap);
   * rows whose objects vanished are logged and kept — never
   * silently dropped. Expired download-all temp zips sweep too.
   */
  async reconcileOrphans(): Promise<{
    pendingRolledBack: number
    orphansDeleted: number
    missingFileIds: string[]
  }> {
    const now = DateTime.now()
    const stuck = await this.vault.listStuckPending(
      now.minus({ milliseconds: PENDING_STUCK_AFTER_MS })
    )
    let pendingRolledBack = 0
    for (const file of stuck) {
      await this.deleteBytesQuietly(file)
      if (await this.vault.deleteFileRow(file.userId, file.id)) {
        pendingRolledBack++
      }
    }

    let orphansDeleted = 0
    const missingFileIds: string[] = []
    // K049-R1: null-backend rows belong to the earliest local backend.
    const earliestLocal = await this.resolver.earliestLocalBackend()
    const defaultLocalId = earliestLocal?.id ?? null
    for (const backendRow of await this.backends.listAll()) {
      const backend = await this.resolver.resolve(backendRow)
      const known = new Set(await this.vault.listStorageKeysForBackend(backendRow.id))
      if (backendRow.id === defaultLocalId) {
        for (const key of await this.vault.listStorageKeysWithoutBackend()) {
          known.add(key)
        }
      }
      for (const object of await backend.listObjects()) {
        if (known.has(object.key)) {
          continue
        }
        const ageMs = object.lastModified ? now.toMillis() - object.lastModified.getTime() : null
        if (ageMs !== null && ageMs < ORPHAN_MIN_AGE_MS) {
          continue
        }
        await backend.delete(object.key).catch(() => undefined)
        orphansDeleted++
      }
      const availableHere = await this.vault.listAvailableForBackend(backendRow.id)
      if (backendRow.id === defaultLocalId) {
        availableHere.push(...(await this.vault.listAvailableWithoutBackend()))
      }
      for (const file of availableHere) {
        if (!(await backend.exists(file.storageKey).catch(() => false))) {
          missingFileIds.push(file.id)
          logger
            .use('app')
            .warn(
              { fileId: file.id, userId: file.userId, backendId: backendRow.id },
              'Vault row has no object on its backend (FS-14)'
            )
        }
      }
    }

    await this.sweepStaleArchives(now)
    return { pendingRolledBack, orphansDeleted, missingFileIds }
  }

  private async sweepStaleArchives(now: DateTime): Promise<void> {
    let names: string[]
    try {
      names = await readdir(downloadsDir())
    } catch {
      return
    }
    for (const name of names) {
      const path = join(downloadsDir(), name)
      try {
        const info = await stat(path)
        if (now.toMillis() - info.mtimeMs > DOWNLOAD_ALL_TOKEN_TTL_MINUTES * 60 * 1000) {
          await unlink(path)
        }
      } catch {
        // Raced with a consume cleanup — fine.
      }
    }
  }

  private async purgeOne(file: VaultFile, action: string): Promise<boolean> {
    if (file.status === 'missing') {
      // K050-Q1: a lost file's bytes are unreachable (location
      // disconnected or blob deleted externally) — purge removes
      // the row without a byte delete and logs the skip.
      logger
        .use('app')
        .warn({ fileId: file.id }, 'Vault purge of a missing file: row removed, bytes unreachable')
    } else {
      try {
        const backend = await this.backendForFile(file)
        await backend.delete(file.storageKey)
      } catch (error) {
        logger
          .use('app')
          .warn({ fileId: file.id, err: error }, 'Vault purge byte delete failed; row kept')
        return false
      }
    }
    return db.transaction(async (trx) => {
      const removed = await this.vault.deleteFileRow(file.userId, file.id, trx)
      if (removed) {
        // K069 (§7.2): permanent purge drops the file's space
        // memberships in this transaction; trash/restore never do.
        await this.spaceReferences.removeItemByReference('vault_file', file.id, trx)
        await this.activity.append(
          { userId: file.userId, via: 'job' },
          {
            action: action as `${string}.${string}`,
            decisionSource: 'automatic',
            result: 'success',
            service: 'vault',
            params: { fileId: file.id, fileName: file.name },
          },
          trx
        )
      }
      return removed
    })
  }

  private async deleteBytesQuietly(file: VaultFile): Promise<void> {
    try {
      const backend = await this.backendForFile(file)
      await backend.delete(file.storageKey)
    } catch {
      // Best effort: the row rollback below is the point of truth.
    }
  }

  /**
   * The managed backend a transfer copy lands on (K050): the same
   * FS-10 weighted pick uploads use, exposed for the transfer job.
   */
  async pickManagedBackendForTransfer(): Promise<{ id: string; backend: StorageBackend }> {
    const row = await this.pickBackend(0)
    return { id: row.id, backend: await this.resolver.resolve(row) }
  }

  /** FS-10: weighted-random among active backends with capacity headroom. */
  private async pickBackend(declaredSizeBytes: number) {
    const candidates = await this.backends.listActive()
    const eligible: Array<{ id: string; weight: number }> = []
    for (const candidate of candidates) {
      const capacity = candidate.capacityBytes === null ? null : Number(candidate.capacityBytes)
      if (capacity !== null) {
        const used = await this.vault.backendUsageBytes(candidate.id)
        if (used + declaredSizeBytes > capacity) {
          continue
        }
      }
      eligible.push({ id: candidate.id, weight: Math.max(1, candidate.weight) })
    }
    if (eligible.length === 0) {
      throw new VaultNoBackendAvailableException()
    }
    // K183 (FS-11): an explicitly chosen primary backend wins for new
    // managed files while it is active with headroom. Files already
    // on other backends keep resolving through their own backendId,
    // so legacy multi-backend files stay downloadable.
    const primaryRow = await this.settings.read(VAULT_PRIMARY_BACKEND_SETTING_KEY)
    const primaryId =
      typeof primaryRow?.value.backendId === 'string' ? primaryRow.value.backendId : null
    if (primaryId && eligible.some((entry) => entry.id === primaryId)) {
      const primary = candidates.find((candidate) => candidate.id === primaryId)
      if (primary) {
        return primary
      }
    }
    const totalWeight = eligible.reduce((sum, entry) => sum + entry.weight, 0)
    let ticket = randomInt(totalWeight)
    for (const entry of eligible) {
      if (ticket < entry.weight) {
        const chosen = candidates.find((candidate) => candidate.id === entry.id)
        if (chosen) {
          return chosen
        }
      }
      ticket -= entry.weight
    }
    return candidates[0]
  }

  private async requireLiveFile(userId: string, fileId: string): Promise<VaultFile> {
    const file = await this.vault.findFile(userId, fileId)
    if (!file || file.deletedAt || file.status === 'pending_upload') {
      throw new VaultFileNotFoundException()
    }
    if (file.status === 'missing' || file.status === 'transferring') {
      // VLT-16/17/18: lost or in-flight files are never presented as
      // downloadable — the typed unavailable error carries them.
      throw new StorageLocationUnavailableException()
    }
    return file
  }

  private async requireAvailableFile(userId: string, fileId: string): Promise<VaultFile> {
    const file = await this.vault.findFile(userId, fileId)
    // K050: `missing` files stay readable as metadata (list/sheet) so
    // the UI can show the lost state; pending rows stay hidden.
    if (!file || (file.status !== 'available' && file.status !== 'missing')) {
      throw new VaultFileNotFoundException()
    }
    return file
  }

  /**
   * VLT-18 task-execution contract: task code reads a file by id and
   * gets a decrypted stream, or this typed error when the file's
   * location is unavailable/disconnected or the file was lost.
   * K053's runner maps `StorageLocationUnavailableException` to
   * `paused_reason = 'file'`; unknown files keep the hiding 404.
   */
  async readForTask(
    userId: string,
    fileId: string
  ): Promise<{ file: VaultFileResource; stream: AsyncIterable<Uint8Array> }> {
    const file = await this.requireLiveFile(userId, fileId)
    return { file: toFileResource(file), stream: await this.decryptStream(file) }
  }

  /**
   * Plaintext hash of the decrypted stream at one backend key —
   * the transfer verification probe (FS-07): the target copy must
   * decrypt to the identical plaintext hash as the source. Consuming
   * the whole stream also verifies every AEAD chunk tag, including
   * the trailing chunk.
   */
  async hashPlaintextAt(
    file: VaultFile,
    backend: StorageBackend,
    storageKey: string
  ): Promise<string> {
    const rawKey = await this.vaultKeys.rawKeyForUserKey(file.userId, file.userKeyId)
    const fileKey = await unwrapFileKey(rawKey, Buffer.from(file.wrappedFileKey))
    const hash = createHash('sha256')
    for await (const chunk of decryptVaultStream(fileKey, backend.getStream(storageKey))) {
      hash.update(chunk)
    }
    return hash.digest('hex')
  }

  private async decryptStream(file: VaultFile): Promise<AsyncIterable<Uint8Array>> {
    const rawKey = await this.vaultKeys.rawKeyForUserKey(file.userId, file.userKeyId)
    const fileKey = await unwrapFileKey(rawKey, Buffer.from(file.wrappedFileKey))
    const backend = await this.backendForFile(file)
    return decryptVaultStream(fileKey, backend.getStream(file.storageKey))
  }
}
