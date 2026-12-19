import { createHash, randomBytes, randomUUID } from 'node:crypto'
import { inject } from '@adonisjs/core'
import logger from '@adonisjs/core/services/logger'
import app from '@adonisjs/core/services/app'
import db from '@adonisjs/lucid/services/db'
import { DateTime } from 'luxon'
import sodium, { type StateAddress } from 'libsodium-wrappers'
import type { TransactionClientContract } from '@adonisjs/lucid/types/database'
import KeyProvider from '#contracts/key_provider'
import UserKey from '#models/user_key'
import VaultKeyRepository from '#repositories/keys/vault_key_repository'
import ActivityService from '#services/activity/activity_service'
import OutboxService from '#services/queue/outbox_service'
import type { Actor } from '#services/actor'
import {
  type VaultFileAddress,
  type VaultFileBytesStore,
} from '#services/keys/vault_file_bytes_store'
import VaultRotationInProgressException from '#exceptions/keys/vault_rotation_in_progress_exception'
import KeyUnwrapFailedException from '#exceptions/key_unwrap_failed_exception'
import SecretDecryptFailedException from '#exceptions/secrets/secret_decrypt_failed_exception'
import BackendVaultFileBytesStore from '#services/vault/backend_vault_file_bytes_store'
import SpaceReferenceService from '#services/spaces/space_reference_service'

/** Job name registered by `app/jobs/vault/rotate_vault_key_job.ts`. */
export const VAULT_ROTATE_JOB_NAME = 'vault.rotateKey'

/**
 * Stable BullMQ job id for a rotation's initial drain job (K048-R1):
 * `rotate()` inspects this id on a resume call to tell a queued drain
 * from a finished/failed one before re-enqueueing.
 */
export function rotationJobId(pendingKeyId: string): string {
  // BullMQ custom job ids cannot contain ':' — hyphen-joined stable id.
  return `vault-rotate-${pendingKeyId}`
}

/** Files re-encrypted per ENC-21 job run before chaining a continuation (K048-R6). */
export const VAULT_ENC21_PAGE_SIZE = 25

const USER_KEY_BYTES = 32
const NONCE_BYTES = 24
const FILE_KEY_BYTES = 32

/**
 * Canonical vault file format (K048, finalized for K049 — see
 * `tools/vault-unlock/README.md`): a libsodium secretstream
 * (`crypto_secretstream_xchacha20poly1305`) under the per-file key.
 * Layout: 24-byte header, then cipher chunks of at most
 * `VAULT_FILE_CHUNK_BYTES + VAULT_STREAM_TAG_BYTES` bytes; only the
 * last chunk carries `TAG_FINAL`. Plaintext is chunked at 64 KiB so a
 * large file is never held whole in memory (ENC-12, FS-05).
 */
export const VAULT_FILE_CHUNK_BYTES = 64 * 1024
export const VAULT_FILE_HEADER_BYTES = 24
export const VAULT_STREAM_TAG_BYTES = 17

/** Export bundle format version (ENC-22). Bump only on shape changes. */
export const VAULT_BUNDLE_FORMAT_VERSION = 1

const ROTATION_BATCH_SIZE = 100

export interface VaultExportBundle {
  formatVersion: number
  /** The user's active key, base64 (32 raw bytes). Crown jewels. */
  userKey: string
  algorithm: string
  createdAt: string
  wrappedFileKeys: Array<{ fileId: string; wrappedKey: string; nonce: string }>
  notes: string[]
}

export type VaultRotationState = 'idle' | 'rotating'

export interface VaultRotationStatus {
  state: VaultRotationState
  /** Rows already on the successor key (all rows when idle). */
  done: number
  /** Secrets + vault files, derived live from row counts (no job table). */
  total: number
  hasVaultFiles: boolean
  pendingVersion: number | null
  /** ENC-21 continuation cursor when a paged run stopped mid-pass (K048-R6). */
  enc21NextCursor: string | null
}

export interface RotateVaultKeyResult {
  newVersion: number
  alreadyRotating: boolean
  /** True when this call re-enqueued a finished/failed drain (K048-R1). */
  resumed: boolean
}

export interface DrainRotationOptions {
  reencryptFiles: boolean
  /** ENC-21 bytes seam; defaults to the managed-local store. */
  fileStore?: VaultFileBytesStore
  /** ENC-21 page cursor: resume after this file id (K048-R6). */
  enc21Cursor?: string | null
}

/**
 * The vault/user key lifecycle (P008, T600 ENC-20..23): export the
 * user's own key as a portable bundle, and rotate it — minting a
 * successor version that stays `pending` while the background drain
 * re-encrypts every secret payload and re-wraps every file key onto
 * it (ENC-20), with an optional full file-bytes re-encryption pass
 * under fresh per-file keys (ENC-21). The old version is retired and
 * the successor activated in the same transaction, only once the
 * drain is empty, so exactly one active key exists at every instant
 * and rows keep decrypting by their own `user_key_id` throughout
 * (K041 semantics).
 *
 * Key material exists only in memory inside these methods: it is
 * never logged, never put in activity params, and never returned by
 * any transformer (the export bundle goes straight to a one-time
 * download from the settings action, VLT-22).
 */
@inject()
export default class VaultKeyService {
  constructor(
    private vaultKeys: VaultKeyRepository,
    private keyProvider: KeyProvider,
    private activity: ActivityService,
    private outbox: OutboxService,
    private backendFileStore: BackendVaultFileBytesStore,
    private spaceReferences: SpaceReferenceService
  ) {}

  /**
   * K049 upload seam: the user's active key material (minting version
   * 1 on first use, K041 pattern) so `VaultService` can wrap a fresh
   * per-file key under the key version the file row will name.
   */
  async activeKeyForUpload(userId: string): Promise<{ keyId: string; rawKey: Uint8Array }> {
    const { keyRow, rawKey } = await this.activeOrMintKeyMaterial(userId)
    return { keyId: keyRow.id, rawKey }
  }

  /**
   * K049 download seam: the raw key behind one `user_keys` row (the
   * row a file's `wrapped_file_key` names), so decrypt-on-read works
   * for files minted under any key version. A missing row is an
   * unwrap failure — never a silent fallback to the active key.
   */
  async rawKeyForUserKey(userId: string, userKeyId: string): Promise<Uint8Array> {
    const keyRow = await this.vaultKeys.findUserKeyById(userId, userKeyId)
    if (!keyRow) {
      throw new KeyUnwrapFailedException()
    }
    return this.unwrapUserKey(keyRow)
  }

  /**
   * ENC-22: the portable bundle — the unwrapped active user key plus
   * every wrapped file key (empty until K049's vault tables exist; the
   * shape is stable from day one). The caller (controller) owns the
   * K019 recent-reauth gate, mirroring the password-change pattern.
   * Refused while a rotation is draining, when no single key unwraps
   * every wrapped file key. Records `vault_key.exported` with no
   * params beyond the user scope — never any key material.
   */
  /** Whether the K049 `vault_files` table exists yet (K046 probe). */
  async vaultFilesAvailable(): Promise<boolean> {
    return this.vaultKeys.vaultFilesTableExists()
  }

  /** One live vault file of the owner, probe-gated (K046 file scope). */
  async findVaultFileForUser(
    userId: string,
    fileId: string
  ): Promise<{ id: string; storageKey: string; backendId: string | null } | null> {
    if (!(await this.vaultKeys.vaultFilesTableExists())) {
      return null
    }
    const row = await this.vaultKeys.findVaultFileForUser(userId, fileId)
    return row ? { id: row.id, storageKey: row.storageKey, backendId: row.backendId } : null
  }

  /** Every live vault file of the owner (K046 everything preview). */
  async listVaultFilesForUser(
    userId: string
  ): Promise<Array<{ id: string; storageKey: string; backendId: string | null }>> {
    if (!(await this.vaultKeys.vaultFilesTableExists())) {
      return []
    }
    const rows = await this.vaultKeys.listVaultFiles(userId)
    return rows.map((row) => ({ id: row.id, storageKey: row.storageKey, backendId: row.backendId }))
  }

  /**
   * Tx-joining row deletion (K046 file/everything erasure): returns
   * the storage addresses so the caller deletes the BYTES after the
   * row transaction commits (K049's reconciler is the FS-14 backstop
   * for any object whose post-commit delete fails).
   */
  async deleteVaultFilesInTransaction(
    userId: string,
    fileIds: string[],
    trx: TransactionClientContract
  ): Promise<Array<{ id: string; storageKey: string; backendId: string | null }>> {
    if (!(await this.vaultKeys.vaultFilesTableExists())) {
      return []
    }
    // K069 (§7.2): erased files drop their space memberships in
    // the caller's transaction (erasure permanent points).
    for (const fileId of fileIds) {
      await this.spaceReferences.removeItemByReference('vault_file', fileId, trx)
    }
    return this.vaultKeys.deleteVaultFilesForUser(userId, fileIds, trx)
  }

  /** The production bytes store for post-commit deletion (K046). */
  vaultFileBytesStore(): VaultFileBytesStore {
    return this.backendFileStore
  }

  async exportBundle(actor: Actor): Promise<VaultExportBundle> {
    const pending = await this.vaultKeys.findPendingUserKey(actor.userId)
    if (pending) {
      throw new VaultRotationInProgressException()
    }

    const { rawKey } = await this.activeOrMintKeyMaterial(actor.userId)

    const wrappedFileKeys: VaultExportBundle['wrappedFileKeys'] = []
    if (await this.vaultKeys.vaultFilesTableExists()) {
      const files = await this.vaultKeys.listVaultFiles(actor.userId)
      for (const file of files) {
        const { nonce, ciphertext } = splitWrappedFileKey(file.wrappedFileKey)
        wrappedFileKeys.push({
          fileId: file.id,
          wrappedKey: Buffer.from(ciphertext).toString('base64'),
          nonce: Buffer.from(nonce).toString('base64'),
        })
      }
    }

    // K048-R5: a rotation may have started while the bundle was being
    // collected — re-check before emitting anything, so a partial
    // (mixed-key) bundle is never served.
    if (await this.vaultKeys.findPendingUserKey(actor.userId)) {
      throw new VaultRotationInProgressException()
    }

    await db.transaction(async (trx) => {
      await this.activity.append(
        actor,
        {
          action: 'vault_key.exported',
          decisionSource: 'user',
          result: 'success',
          params: {},
        },
        trx
      )
    })

    return {
      formatVersion: VAULT_BUNDLE_FORMAT_VERSION,
      userKey: Buffer.from(rawKey).toString('base64'),
      algorithm: 'XChaCha20-Poly1305 (libsodium)',
      createdAt: DateTime.now().toISO(),
      wrappedFileKeys,
      notes: [
        'userKey is your raw vault key (32 bytes, base64). Keep this bundle offline and secret.',
        "Each wrappedFileKeys entry unwraps with userKey (XChaCha20-Poly1305, given nonce) to that file's 32-byte file key.",
        'Vault files are libsodium secretstreams under their file key: 24-byte header, then ≤64 KiB plaintext chunks (+17 byte tag each), last chunk marked final. See tools/vault-unlock/README.md.',
      ],
    }
  }

  /**
   * ENC-20/21 entry point: mints the successor version as `pending`
   * and queues the drain job through the outbox in the same
   * transaction (DAC-22), under a stable BullMQ job id. While a
   * rotation is already in flight this is the recovery path
   * (K048-R1): the existing drain job is inspected by its stable id —
   * still waiting/active/delayed/prioritized means it is genuinely
   * running and nothing is queued; completed/failed (or missing)
   * means the resume re-enqueues the drain through the outbox,
   * removing the finished job first so BullMQ does not dedupe it
   * away. The caller owns the K019 recent-reauth gate.
   */
  async rotate(actor: Actor, options: { reencryptFiles: boolean }): Promise<RotateVaultKeyResult> {
    // K041-R1 pattern: mint-on-first-use lives in its own transaction,
    // before the rotation transaction opens.
    await this.activeOrMintKeyMaterial(actor.userId)

    const started = await db.transaction(async (trx) => {
      await this.vaultKeys.lockUserKeyLifecycle(actor.userId, trx)

      const pending = await this.vaultKeys.findPendingUserKey(actor.userId, trx)
      if (pending) {
        return { newVersion: pending.version, pendingKeyId: pending.id, alreadyRotating: true }
      }

      const rawKey = new Uint8Array(randomBytes(USER_KEY_BYTES))
      const wrapped = await this.keyProvider.wrapKey(rawKey)
      const version = (await this.vaultKeys.maxUserKeyVersion(actor.userId, trx)) + 1
      const created = await this.vaultKeys.createUserKey(
        {
          userId: actor.userId,
          version,
          wrappedKey: Buffer.from(wrapped.ciphertext),
          nonce: Buffer.from(wrapped.nonce),
          keyProvider: wrapped.provider,
          masterKeyRef: wrapped.provider,
          status: 'pending',
        },
        trx
      )

      await this.activity.append(
        actor,
        {
          action: 'vault_key.rotated',
          decisionSource: 'user',
          result: 'success',
          params: { reencryptFiles: options.reencryptFiles, newVersion: version },
        },
        trx
      )
      await this.outbox.add(
        actor.userId,
        VAULT_ROTATE_JOB_NAME,
        { userId: actor.userId, reencryptFiles: options.reencryptFiles },
        trx,
        { jobId: rotationJobId(created.id) }
      )

      return { newVersion: created.version, pendingKeyId: created.id, alreadyRotating: false }
    })

    if (!started.alreadyRotating) {
      return { newVersion: started.newVersion, alreadyRotating: false, resumed: false }
    }

    // Resume inspection runs after the transaction commits: Redis
    // state must never be decided inside the Postgres transaction.
    const stableJobId = rotationJobId(started.pendingKeyId)
    const queue = await app.container.make('queue')
    let state: string | undefined
    try {
      state = await queue.getJobState(VAULT_ROTATE_JOB_NAME, stableJobId)
    } catch {
      state = undefined
    }
    if (
      state === 'waiting' ||
      state === 'active' ||
      state === 'delayed' ||
      state === 'prioritized'
    ) {
      return { newVersion: started.newVersion, alreadyRotating: true, resumed: false }
    }
    if (state) {
      await queue.removeJob(VAULT_ROTATE_JOB_NAME, stableJobId).catch(() => false)
    }
    await db.transaction(async (trx) => {
      await this.outbox.add(
        actor.userId,
        VAULT_ROTATE_JOB_NAME,
        { userId: actor.userId, reencryptFiles: options.reencryptFiles },
        trx,
        { jobId: stableJobId }
      )
    })
    return { newVersion: started.newVersion, alreadyRotating: true, resumed: true }
  }

  /**
   * The rotation drain, run by the BullMQ job (and directly by tests):
   * chunked (100 rows per read batch), one transaction per row, and
   * resumable — every step is conditional on the row still sitting on
   * the key version it was read under, so a crashed or retried run
   * simply continues with whatever rows remain. Secrets created while
   * the drain runs land on the still-active old version and are
   * picked up by the next pass. Finishes with the atomic activation
   * swap and a `vault_key.rotation_completed` activity entry.
   */
  async drainRotation(userId: string, options: DrainRotationOptions): Promise<VaultRotationStatus> {
    const pending = await this.vaultKeys.findPendingUserKey(userId)
    if (!pending) {
      return this.rotationStatus(userId)
    }
    const active = await this.vaultKeys.findActiveUserKey(userId)
    if (!active) {
      throw new Error('Vault key rotation found no active user key.')
    }

    const pendingRaw = await this.unwrapUserKey(pending)
    const rawByKeyId = new Map<string, Uint8Array>([[active.id, await this.unwrapUserKey(active)]])
    const rawForRow = async (keyRow: UserKey): Promise<Uint8Array> => {
      if (keyRow.id === pending.id) {
        return pendingRaw
      }
      const cached = rawByKeyId.get(keyRow.id)
      if (cached) {
        return cached
      }
      const raw = await this.unwrapUserKey(keyRow)
      rawByKeyId.set(keyRow.id, raw)
      return raw
    }
    const rawForKeyId = async (userId2: string, keyId: string): Promise<Uint8Array> => {
      if (keyId === pending.id) {
        return pendingRaw
      }
      const cached = rawByKeyId.get(keyId)
      if (cached) {
        return cached
      }
      const keyRow = await this.vaultKeys.findUserKeyById(userId2, keyId)
      if (!keyRow) {
        throw new KeyUnwrapFailedException()
      }
      return rawForRow(keyRow)
    }

    const hasVaultFiles = await this.vaultKeys.vaultFilesTableExists()
    const reencryptFiles = options.reencryptFiles && hasVaultFiles
    let enc21Done = !reencryptFiles

    // Outer loop: ENC-21 (or rows written during the drain) can leave
    // fresh rows behind on the old key; re-pass until a full pass
    // finds nothing left to move.
    //
    // K048-R6 bound: the ENC-21 pass moves at most
    // {@link VAULT_ENC21_PAGE_SIZE} files per job run (files are the
    // unbounded-cost rows — gigabytes of stream IO), then chains a
    // continuation job carrying the cursor instead of swapping. The
    // secrets pass stays unbounded within the run by design: secret
    // payloads are small rows (≤8 KiB values), read in 100-row batches
    // with one transaction per row, and a retry resumes exactly where
    // the conditional updates stopped — bounding it would only add
    // cursor state for negligible per-row cost.
    for (;;) {
      await this.drainSecrets(userId, pending.id, rawForKeyId)
      if (hasVaultFiles) {
        await this.drainVaultFileWraps(userId, pending.id, pendingRaw, rawForKeyId)
      }
      if (!enc21Done) {
        const page = await this.reencryptVaultFiles(
          userId,
          pending,
          pendingRaw,
          rawForKeyId,
          options
        )
        if (page.hasMore) {
          await db.transaction(async (trx) => {
            await this.outbox.add(
              userId,
              VAULT_ROTATE_JOB_NAME,
              { userId, reencryptFiles: true, enc21Cursor: page.lastId },
              trx,
              { jobId: `${rotationJobId(pending.id)}-${page.lastId}` }
            )
          })
          const status = await this.rotationStatus(userId)
          return { ...status, enc21NextCursor: page.lastId }
        }
        enc21Done = true
      }

      const remainingSecrets = await this.vaultKeys.countSecretsForUser(userId)
      const secretsOnPending = await this.vaultKeys.countSecretsOnKey(userId, pending.id)
      const remainingFiles = hasVaultFiles
        ? (await this.vaultKeys.countVaultFilesForUser(userId)) -
          (await this.vaultKeys.countVaultFilesOnKey(userId, pending.id))
        : 0
      if (remainingSecrets - secretsOnPending <= 0 && remainingFiles <= 0) {
        break
      }
    }

    const actor: Actor = { userId, via: 'job' }
    const swapped = await db.transaction(async (trx) => {
      await this.vaultKeys.lockUserKeyLifecycle(userId, trx)
      const stillPending = await this.vaultKeys.findPendingUserKey(userId, trx)
      if (!stillPending || stillPending.id !== pending.id) {
        return false
      }
      const secretsLeft =
        (await this.vaultKeys.countSecretsForUser(userId, trx)) -
        (await this.vaultKeys.countSecretsOnKey(userId, pending.id, trx))
      if (secretsLeft > 0) {
        return false
      }
      if (hasVaultFiles) {
        const filesLeft =
          (await this.vaultKeys.countVaultFilesForUser(userId, trx)) -
          (await this.vaultKeys.countVaultFilesOnKey(userId, pending.id, trx))
        if (filesLeft > 0) {
          return false
        }
      }
      const activated = await this.vaultKeys.retireActiveAndActivatePending(userId, pending.id, trx)
      if (!activated) {
        return false
      }
      await this.activity.append(
        actor,
        {
          action: 'vault_key.rotation_completed',
          decisionSource: 'automatic',
          result: 'success',
          params: { reencryptFiles: options.reencryptFiles, newVersion: pending.version },
        },
        trx
      )
      return true
    })

    if (!swapped) {
      // Rows arrived (or a racing swap won) between the last pass and
      // the swap transaction: the job retry re-runs the whole drain,
      // which is idempotent, and finds nothing to do if the swap won.
      throw new Error('Vault key rotation could not complete its activation swap.')
    }

    return this.rotationStatus(userId)
  }

  /**
   * Progress derived from live row counts — no job-state table:
   * `done` counts secrets/files already on the pending successor,
   * `total` counts all of the user's secrets/files. When idle there
   * is no pending version and everything is done by definition.
   */
  async rotationStatus(userId: string): Promise<VaultRotationStatus> {
    const vaultTableExists = await this.vaultKeys.vaultFilesTableExists()
    const secretsTotal = await this.vaultKeys.countSecretsForUser(userId)
    const filesTotal = vaultTableExists ? await this.vaultKeys.countVaultFilesForUser(userId) : 0
    const total = secretsTotal + filesTotal
    // Per-user, not table presence: gates the ENC-21 choice in the UI.
    const hasVaultFiles = filesTotal > 0

    const pending = await this.vaultKeys.findPendingUserKey(userId)
    if (!pending) {
      return {
        state: 'idle',
        done: total,
        total,
        hasVaultFiles,
        pendingVersion: null,
        enc21NextCursor: null,
      }
    }

    const secretsDone = await this.vaultKeys.countSecretsOnKey(userId, pending.id)
    const filesDone = vaultTableExists
      ? await this.vaultKeys.countVaultFilesOnKey(userId, pending.id)
      : 0
    return {
      state: 'rotating',
      done: secretsDone + filesDone,
      total,
      hasVaultFiles,
      pendingVersion: pending.version,
      enc21NextCursor: null,
    }
  }

  private async drainSecrets(
    userId: string,
    pendingKeyId: string,
    rawForKeyId: (userId: string, keyId: string) => Promise<Uint8Array>
  ): Promise<void> {
    for (;;) {
      const batch = await this.vaultKeys.listSecretsNotOnKey(
        userId,
        pendingKeyId,
        ROTATION_BATCH_SIZE
      )
      if (batch.length === 0) {
        return
      }
      for (const secret of batch) {
        const oldRaw = await rawForKeyId(userId, secret.userKeyId)
        const plaintext = await decryptSecretPayload(oldRaw, secret.ciphertext, secret.nonce)
        const pendingRaw = await rawForKeyId(userId, pendingKeyId)
        const encrypted = await encryptSecretPayload(pendingRaw, plaintext)
        await db.transaction(async (trx) => {
          await this.vaultKeys.updateSecretEncryption(
            userId,
            secret.id,
            secret.userKeyId,
            { userKeyId: pendingKeyId, ciphertext: encrypted.ciphertext, nonce: encrypted.nonce },
            trx
          )
        })
      }
    }
  }

  /**
   * K048-Q1: rotation also re-encrypts `summary_encrypted` when the
   * column exists (ENC-20's "file keys and secrets only" yields to
   * ENC-30 for summaries — summaries are user-key ciphertext too
   * (ENC-40)); per-row conditional update in the same transaction as
   * the file-key re-wrap. Absent column/row value → skipped silently.
   * Summary layout is the canonical nonce‖ciphertext wrap layout.
   */
  private async drainVaultFileWraps(
    userId: string,
    pendingKeyId: string,
    pendingRaw: Uint8Array,
    rawForKeyId: (userId: string, keyId: string) => Promise<Uint8Array>
  ): Promise<void> {
    for (;;) {
      const batch = await this.vaultKeys.listVaultFilesNotOnKey(
        userId,
        pendingKeyId,
        ROTATION_BATCH_SIZE
      )
      if (batch.length === 0) {
        return
      }
      for (const file of batch) {
        const oldRaw = await rawForKeyId(userId, file.userKeyId)
        const fileKey = await unwrapFileKey(oldRaw, file.wrappedFileKey)
        const rewrapped = await wrapFileKey(pendingRaw, fileKey)
        let summaryEncrypted: Buffer | undefined
        if (file.summaryEncrypted) {
          const summaryPlaintext = await unwrapFileKey(oldRaw, file.summaryEncrypted)
          summaryEncrypted = await wrapFileKey(pendingRaw, summaryPlaintext)
        }
        await db.transaction(async (trx) => {
          await this.vaultKeys.updateVaultFileWrap(
            userId,
            file.id,
            file.userKeyId,
            {
              userKeyId: pendingKeyId,
              wrappedFileKey: rewrapped,
              ...(summaryEncrypted !== undefined ? { summaryEncrypted } : {}),
            },
            trx
          )
        })
      }
    }
  }

  /**
   * One ENC-21 page (K048-R6): files after the cursor, at most
   * {@link VAULT_ENC21_PAGE_SIZE} re-encrypted this run.
   *
   * ENC-21: each file's bytes are re-encrypted under a FRESH per-file
   * key at a NEW storage key, verified by streaming SHA-256 over the
   * plaintext on both sides (K048-R4 — a mismatch aborts with the
   * source untouched), and only then is the row swapped (wrap +
   * storage key) in one transaction; the old bytes are deleted last.
   * Idempotent: a file already re-encrypted this rotation simply
   * decrypts under its current (fresh) key and is re-encrypted again
   * on a retry.
   */
  private async reencryptVaultFiles(
    userId: string,
    pending: UserKey,
    pendingRaw: Uint8Array,
    rawForKeyId: (userId: string, keyId: string) => Promise<Uint8Array>,
    options: DrainRotationOptions
  ): Promise<{ hasMore: boolean; lastId: string | null }> {
    const store = options.fileStore ?? this.backendFileStore
    const fetched = await this.vaultKeys.listVaultFilesPage(
      userId,
      options.enc21Cursor ?? null,
      VAULT_ENC21_PAGE_SIZE + 1
    )
    const hasMore = fetched.length > VAULT_ENC21_PAGE_SIZE
    const files = fetched.slice(0, VAULT_ENC21_PAGE_SIZE)

    for (const file of files) {
      const sourceAddress: VaultFileAddress = {
        backendId: file.backendId,
        locationId: file.locationId,
        storageKey: file.storageKey,
      }
      const currentRaw = await rawForKeyId(userId, file.userKeyId)
      const currentFileKey = await unwrapFileKey(currentRaw, file.wrappedFileKey)
      const freshFileKey = new Uint8Array(randomBytes(FILE_KEY_BYTES))
      const tempAddress: VaultFileAddress = {
        backendId: file.backendId,
        locationId: file.locationId,
        storageKey: `${file.storageKey}.rot-${randomUUID()}`,
      }

      const sourceHash = createHash('sha256')
      const plaintext = async function* (): AsyncGenerator<Uint8Array> {
        for await (const chunk of decryptVaultStream(currentFileKey, store.read(sourceAddress))) {
          sourceHash.update(chunk)
          yield chunk
        }
      }
      await store.write(tempAddress, encryptVaultStream(freshFileKey, plaintext()))

      try {
        const verifyHash = createHash('sha256')
        for await (const chunk of decryptVaultStream(freshFileKey, store.read(tempAddress))) {
          verifyHash.update(chunk)
        }
        if (verifyHash.digest('hex') !== sourceHash.digest('hex')) {
          throw new Error('Vault file re-encryption verification failed.')
        }
      } catch (error) {
        await store.delete(tempAddress).catch(() => undefined)
        throw error
      }

      const rewrapped = await wrapFileKey(pendingRaw, freshFileKey)
      // FS-07 switchover (K048-Q3): the new bytes are fully written,
      // fsynced (local store) and hash-verified at the new storage key
      // BEFORE this transaction. The row swap is the single atomic
      // point of truth: a crash before it leaves old bytes + old wrap
      // consistent, a crash after it leaves new bytes + new wrap plus
      // at most an orphaned old object for K049's reconciler — never
      // a dangling pointer to mismatched bytes.
      const swapped = await db.transaction(async (trx) =>
        this.vaultKeys.updateVaultFileWrapAndStorage(
          userId,
          file.id,
          file.userKeyId,
          {
            userKeyId: pending.id,
            wrappedFileKey: rewrapped,
            storageKey: tempAddress.storageKey,
          },
          {
            storageKey: file.storageKey,
            backendId: file.backendId,
            locationId: file.locationId,
          },
          trx
        )
      )
      if (!swapped) {
        // K050-R6 CAS loser: another writer (a transfer flip) moved
        // the row first. Abort this file's swap, drop the temp copy,
        // and leave the row on the winner's consistent triple — the
        // file stays on the old key version and the next drain
        // retries it (progress derives from live row counts).
        logger
          .use('app')
          .warn(
            { userId, fileId: file.id },
            'Vault rotation swap lost CAS race; will retry on next drain'
          )
        await store.delete(tempAddress).catch(() => undefined)
        continue
      }
      await store.delete(sourceAddress).catch(() => undefined)
    }

    return { hasMore, lastId: files.length > 0 ? files[files.length - 1].id : null }
  }

  private async unwrapUserKey(keyRow: UserKey): Promise<Uint8Array> {
    return this.keyProvider.unwrapKey({
      provider: keyRow.keyProvider,
      nonce: new Uint8Array(keyRow.nonce),
      ciphertext: new Uint8Array(keyRow.wrappedKey),
    })
  }

  /**
   * The user's active key material, minting version 1 on first use —
   * the K041 pattern: its own transaction, serialized per user by the
   * advisory lifecycle lock taken before the active-key read.
   */
  private async activeOrMintKeyMaterial(
    userId: string
  ): Promise<{ keyRow: UserKey; rawKey: Uint8Array }> {
    return db.transaction(async (trx) => {
      await this.vaultKeys.lockUserKeyLifecycle(userId, trx)
      const existing = await this.vaultKeys.findActiveUserKey(userId, trx)
      if (existing) {
        return { keyRow: existing, rawKey: await this.unwrapUserKey(existing) }
      }

      const rawKey = new Uint8Array(randomBytes(USER_KEY_BYTES))
      const wrapped = await this.keyProvider.wrapKey(rawKey)
      const version = (await this.vaultKeys.maxUserKeyVersion(userId, trx)) + 1
      const keyRow = await this.vaultKeys.createUserKey(
        {
          userId,
          version,
          wrappedKey: Buffer.from(wrapped.ciphertext),
          nonce: Buffer.from(wrapped.nonce),
          keyProvider: wrapped.provider,
          masterKeyRef: wrapped.provider,
          status: 'active',
        },
        trx
      )
      return { keyRow, rawKey }
    })
  }
}

/** Canonical `vault_files.wrapped_file_key` layout: nonce ‖ ciphertext. */
function splitWrappedFileKey(combined: Buffer): { nonce: Uint8Array; ciphertext: Uint8Array } {
  if (combined.length <= NONCE_BYTES) {
    throw new KeyUnwrapFailedException()
  }
  return {
    nonce: new Uint8Array(combined.subarray(0, NONCE_BYTES)),
    ciphertext: new Uint8Array(combined.subarray(NONCE_BYTES)),
  }
}

export async function wrapFileKey(userKey: Uint8Array, fileKey: Uint8Array): Promise<Buffer> {
  await sodium.ready
  const nonce = sodium.randombytes_buf(NONCE_BYTES)
  const ciphertext = sodium.crypto_aead_xchacha20poly1305_ietf_encrypt(
    fileKey,
    null,
    null,
    nonce,
    userKey
  )
  return Buffer.concat([Buffer.from(nonce), Buffer.from(ciphertext)])
}

export async function unwrapFileKey(userKey: Uint8Array, combined: Buffer): Promise<Uint8Array> {
  await sodium.ready
  const { nonce, ciphertext } = splitWrappedFileKey(combined)
  try {
    return new Uint8Array(
      sodium.crypto_aead_xchacha20poly1305_ietf_decrypt(null, ciphertext, null, nonce, userKey)
    )
  } catch {
    throw new KeyUnwrapFailedException()
  }
}

async function encryptSecretPayload(
  rawKey: Uint8Array,
  value: string
): Promise<{ ciphertext: Buffer; nonce: Buffer }> {
  await sodium.ready
  const nonce = sodium.randombytes_buf(NONCE_BYTES)
  const ciphertext = sodium.crypto_aead_xchacha20poly1305_ietf_encrypt(
    new TextEncoder().encode(value),
    null,
    null,
    nonce,
    rawKey
  )
  return { ciphertext: Buffer.from(ciphertext), nonce: Buffer.from(nonce) }
}

async function decryptSecretPayload(
  rawKey: Uint8Array,
  ciphertext: Buffer,
  nonce: Buffer
): Promise<string> {
  await sodium.ready
  try {
    if (nonce.length !== NONCE_BYTES) {
      throw new Error('invalid nonce length')
    }
    const plaintext = sodium.crypto_aead_xchacha20poly1305_ietf_decrypt(
      null,
      new Uint8Array(ciphertext),
      null,
      new Uint8Array(nonce),
      rawKey
    )
    return new TextDecoder().decode(plaintext)
  } catch {
    throw new SecretDecryptFailedException()
  }
}

function concatBytes(parts: Uint8Array[]): Uint8Array {
  const total = parts.reduce((sum, part) => sum + part.length, 0)
  const out = new Uint8Array(total)
  let offset = 0
  for (const part of parts) {
    out.set(part, offset)
    offset += part.length
  }
  return out
}

/**
 * Secretstream encryption over arbitrary plaintext chunks: re-chunks
 * to `VAULT_FILE_CHUNK_BYTES`, tags every chunk `TAG_MESSAGE` except
 * the last, which is `TAG_FINAL` (an empty plaintext yields one empty
 * final chunk).
 */
export async function* encryptVaultStream(
  fileKey: Uint8Array,
  source: AsyncIterable<Uint8Array>
): AsyncGenerator<Uint8Array> {
  await sodium.ready
  const pushState = sodium.crypto_secretstream_xchacha20poly1305_init_push(fileKey)
  yield new Uint8Array(pushState.header)

  let buffered: Uint8Array = new Uint8Array(0)
  for await (const chunk of source) {
    buffered = concatBytes([buffered, chunk])
    while (buffered.length > VAULT_FILE_CHUNK_BYTES) {
      const piece = buffered.subarray(0, VAULT_FILE_CHUNK_BYTES)
      buffered = buffered.subarray(VAULT_FILE_CHUNK_BYTES)
      yield new Uint8Array(
        sodium.crypto_secretstream_xchacha20poly1305_push(
          pushState.state,
          piece,
          null,
          sodium.crypto_secretstream_xchacha20poly1305_TAG_MESSAGE
        )
      )
    }
  }
  yield new Uint8Array(
    sodium.crypto_secretstream_xchacha20poly1305_push(
      pushState.state,
      buffered,
      null,
      sodium.crypto_secretstream_xchacha20poly1305_TAG_FINAL
    )
  )
}

/**
 * Secretstream decryption matching {@link encryptVaultStream}: holds
 * back one cipher chunk so only the true last chunk is pulled as
 * `TAG_FINAL`; a stream that ends without a final chunk is refused.
 */
export async function* decryptVaultStream(
  fileKey: Uint8Array,
  source: AsyncIterable<Uint8Array>
): AsyncGenerator<Uint8Array> {
  await sodium.ready
  const cipherChunkBytes = VAULT_FILE_CHUNK_BYTES + VAULT_STREAM_TAG_BYTES
  let buffered: Uint8Array = new Uint8Array(0)
  let pullState: StateAddress | null = null

  const ensurePullState = (): StateAddress => {
    if (!pullState) {
      const header = buffered.subarray(0, VAULT_FILE_HEADER_BYTES)
      buffered = buffered.subarray(VAULT_FILE_HEADER_BYTES)
      pullState = sodium.crypto_secretstream_xchacha20poly1305_init_pull(header, fileKey)
    }
    return pullState
  }

  for await (const chunk of source) {
    buffered = concatBytes([buffered, chunk])
    if (!pullState && buffered.length < VAULT_FILE_HEADER_BYTES) {
      continue
    }
    const state = ensurePullState()
    while (buffered.length > cipherChunkBytes) {
      const piece = buffered.subarray(0, cipherChunkBytes)
      buffered = buffered.subarray(cipherChunkBytes)
      const pulled = sodium.crypto_secretstream_xchacha20poly1305_pull(state, piece, null)
      if (!pulled || pulled.tag !== sodium.crypto_secretstream_xchacha20poly1305_TAG_MESSAGE) {
        throw new Error('Vault file stream chunk is out of place.')
      }
      yield new Uint8Array(pulled.message)
    }
  }

  if (!pullState) {
    if (buffered.length < VAULT_FILE_HEADER_BYTES) {
      throw new Error('Vault file stream is truncated.')
    }
    ensurePullState()
  }
  if (buffered.length === 0 || buffered.length > cipherChunkBytes) {
    throw new Error('Vault file stream is truncated.')
  }
  const final = sodium.crypto_secretstream_xchacha20poly1305_pull(pullState!, buffered, null)
  if (!final || final.tag !== sodium.crypto_secretstream_xchacha20poly1305_TAG_FINAL) {
    throw new Error('Vault file stream has no final chunk.')
  }
  yield new Uint8Array(final.message)
}
