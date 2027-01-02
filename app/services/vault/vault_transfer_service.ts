import { randomBytes } from 'node:crypto'
import { inject } from '@adonisjs/core'
import db from '@adonisjs/lucid/services/db'
import logger from '@adonisjs/core/services/logger'
import type { StorageBackend } from '#contracts/storage_backend'
import type VaultTransfer from '#models/vault_transfer'
import StorageLocationRepository from '#repositories/vault/storage_location_repository'
import VaultRepository from '#repositories/vault/vault_repository'
import VaultTransferRepository from '#repositories/vault/vault_transfer_repository'
import ActivityService from '#services/activity/activity_service'
import OutboxService from '#services/queue/outbox_service'
import type { Actor } from '#services/actor'
import StorageBackendResolver from '#services/vault/storage_backend_resolver'
import VaultService from '#services/vault/vault_service'
import StorageLocationNotFoundException from '#exceptions/vault/storage_location_not_found_exception'
import VaultFileNotFoundException from '#exceptions/vault/vault_file_not_found_exception'
import VaultInvalidOperationException from '#exceptions/vault/vault_invalid_operation_exception'
import VaultQuotaExceededException from '#exceptions/vault/vault_quota_exceeded_exception'

/** Job name registered by `app/jobs/vault/transfer_job.ts`. */
export const VAULT_TRANSFER_JOB_NAME = 'vault.transfer'

export interface StartTransferInput {
  toLocationId: string
  /** Single-file transfer; omit to move everything in the source. */
  fileId?: string | null
  /** Source location for whole-location transfers. */
  fromLocationId?: string | null
}

export interface VaultTransferResource {
  id: string
  fromLocationId: string | null
  toLocationId: string | null
  fileId: string | null
  status: string
  filesTotal: number
  filesDone: number
  error: string | null
  createdAt: string
}

function toResource(transfer: VaultTransfer): VaultTransferResource {
  return {
    id: transfer.id,
    fromLocationId: transfer.fromLocationId,
    toLocationId: transfer.toLocationId,
    fileId: transfer.fileId,
    status: transfer.status,
    filesTotal: transfer.filesTotal,
    filesDone: transfer.filesDone,
    error: transfer.error,
    createdAt: transfer.createdAt.toISO() ?? transfer.createdAt.toJSDate().toISOString(),
  }
}

/**
 * Resumable inter-location transfers (K050, FS-07/VLT-14): ciphertext
 * streams file by file to the target location, each copy verifies by
 * plaintext-hash comparison (full decrypt of source and target,
 * AEAD tags included) BEFORE the row flips, and source bytes are
 * deleted LAST, only after the flip. A crash mid-transfer leaves
 * the row `pending|running|failed` with progress counters — rerunning
 * resumes from the files still in the source location; flipped files
 * are never recopied. One active transfer per user bounds bandwidth
 * abuse (T102 cross-cutting).
 */
@inject()
export default class VaultTransferService {
  constructor(
    private transfers: VaultTransferRepository,
    private locations: StorageLocationRepository,
    private vault: VaultRepository,
    private vaultService: VaultService,
    private resolver: StorageBackendResolver,
    private activity: ActivityService,
    private outbox: OutboxService
  ) {}

  async getTransfer(actor: Actor, transferId: string): Promise<VaultTransferResource> {
    const transfer = await this.transfers.findForUser(actor.userId, transferId)
    if (!transfer) {
      throw new VaultInvalidOperationException('The transfer was not found.')
    }
    return toResource(transfer)
  }

  async activeTransfer(actor: Actor): Promise<VaultTransferResource | null> {
    const transfer = await this.transfers.findActiveForUser(actor.userId)
    return transfer ? toResource(transfer) : null
  }

  async latestTransfer(actor: Actor): Promise<VaultTransferResource | null> {
    const transfer = await this.transfers.listLatestForUser(actor.userId)
    return transfer ? toResource(transfer) : null
  }

  /**
   * Start a transfer: quota pre-checks run BEFORE anything moves
   * (VLT-15 — managed targets refuse over-quota up front; external
   * targets consult the provider quota when it answers).
   */
  async startTransfer(actor: Actor, input: StartTransferInput): Promise<VaultTransferResource> {
    const toLocation = await this.locations.findForUser(actor.userId, input.toLocationId)
    if (!toLocation) {
      throw new StorageLocationNotFoundException()
    }
    if (toLocation.status !== 'available') {
      throw new VaultInvalidOperationException('That location is not available.')
    }

    let fromLocationId: string | null = input.fromLocationId ?? null
    let fileId: string | null = input.fileId ?? null
    let files
    if (fileId) {
      const file = await this.vault.findFile(actor.userId, fileId)
      if (!file || file.deletedAt || file.status === 'pending_upload') {
        throw new VaultFileNotFoundException()
      }
      if (file.status !== 'available') {
        throw new VaultInvalidOperationException('That file cannot be moved right now.')
      }
      fromLocationId = file.locationId
      files = [file]
    } else {
      if (!fromLocationId) {
        throw new VaultInvalidOperationException('Choose a file or a source location.')
      }
      const from = await this.locations.findForUser(actor.userId, fromLocationId)
      if (!from) {
        throw new StorageLocationNotFoundException()
      }
      files = await this.vault.listAvailableForLocation(actor.userId, fromLocationId)
    }
    if (fromLocationId === toLocation.id) {
      throw new VaultInvalidOperationException('The file is already in that location.')
    }

    const active = await this.transfers.findActiveForUser(actor.userId)
    if (active) {
      throw new VaultInvalidOperationException('Another transfer is already in progress.')
    }

    const movingBytes = files.reduce((sum, file) => sum + Number(file.sizeBytes), 0)
    await this.assertTargetFits(actor, toLocation, movingBytes)

    const transfer = await db.transaction(async (trx) => {
      const created = await this.transfers.create(
        {
          userId: actor.userId,
          fromLocationId,
          toLocationId: toLocation.id,
          fileId,
          filesTotal: files.length,
        },
        trx
      )
      await this.outbox.add(actor.userId, VAULT_TRANSFER_JOB_NAME, { transferId: created.id }, trx)
      await this.activity.append(
        actor,
        {
          action: 'vault_transfer.started',
          decisionSource: 'user',
          result: 'success',
          service: 'vault',
          params: {
            transferId: created.id,
            ...(fromLocationId ? { fromLocationId } : {}),
            toLocationId: toLocation.id,
            ...(fileId ? { fileId } : {}),
            filesTotal: files.length,
          },
        },
        trx
      )
      return created
    })
    return toResource(transfer)
  }

  /** Re-enqueue a failed transfer (resume after the failure cause clears). */
  async resumeTransfer(actor: Actor, transferId: string): Promise<VaultTransferResource> {
    const transfer = await this.transfers.findForUser(actor.userId, transferId)
    // K050-R8: only a FAILED transfer resumes — pending/running are
    // already queued or executing, done is history.
    if (!transfer || transfer.status !== 'failed') {
      throw new VaultInvalidOperationException('That transfer cannot be resumed.')
    }
    const active = await this.transfers.findActiveForUser(actor.userId)
    if (active && active.id !== transfer.id) {
      throw new VaultInvalidOperationException('Another transfer is already in progress.')
    }
    // K150: resuming re-checks the hosted quota, so a resume after
    // limits tightened cannot bypass them.
    if (transfer.toLocationId) {
      const toLocation = await this.locations.findForUser(actor.userId, transfer.toLocationId)
      if (!toLocation) {
        throw new VaultInvalidOperationException('That transfer cannot be resumed.')
      }
      let movingBytes = 0
      if (transfer.fileId) {
        const file = await this.vault.findFile(actor.userId, transfer.fileId)
        if (file && file.locationId !== transfer.toLocationId) {
          movingBytes = Number(file.sizeBytes)
        }
      } else if (transfer.fromLocationId) {
        const remaining = await this.vault.listAvailableForLocation(
          actor.userId,
          transfer.fromLocationId
        )
        movingBytes = remaining.reduce((sum, file) => sum + Number(file.sizeBytes), 0)
      }
      await this.assertTargetFits(actor, toLocation, movingBytes)
    }
    await db.transaction(async (trx) => {
      await this.outbox.add(actor.userId, VAULT_TRANSFER_JOB_NAME, { transferId: transfer.id }, trx)
    })
    const saved = await this.transfers.findForUser(actor.userId, transfer.id)
    return toResource(saved ?? transfer)
  }

  private async assertTargetFits(
    actor: Actor,
    toLocation: { id: string; kind: string },
    movingBytes: number
  ): Promise<void> {
    if (toLocation.kind === 'managed') {
      const { usedBytes, quotaBytes } = await this.vaultService.usageFor(actor)
      if (quotaBytes !== null && usedBytes + movingBytes > quotaBytes) {
        throw new VaultQuotaExceededException()
      }
      return
    }
    // External target: provider quota when it answers; unknown quota
    // proceeds with a warning activity trail (VLT-15).
    try {
      const location = await this.locations.findById(toLocation.id)
      if (location) {
        const backend = await this.resolver.resolveForLocation(location)
        const quota = await backend.quota()
        if (
          quota.limitBytes !== null &&
          quota.usageBytes !== null &&
          quota.usageBytes + movingBytes > quota.limitBytes
        ) {
          throw new VaultQuotaExceededException()
        }
      }
    } catch (error) {
      if (error instanceof VaultQuotaExceededException) {
        throw error
      }
      logger
        .use('app')
        .warn(
          { locationId: toLocation.id, err: error },
          'Transfer quota probe failed; proceeding without a pre-check'
        )
    }
  }

  private async targetBackendFor(location: {
    id: string
    kind: string
  }): Promise<{ backend: StorageBackend; backendId: string | null }> {
    if (location.kind === 'google_drive') {
      const row = await this.locations.findById(location.id)
      if (!row) {
        throw new StorageLocationNotFoundException()
      }
      return { backend: await this.resolver.resolveForLocation(row), backendId: null }
    }
    const backend = await this.vaultService.pickManagedBackendForTransfer()
    return { backend: backend.backend, backendId: backend.id }
  }

  /**
   * The job body (`vault.transfer`), safe to run any number of times:
   * files already flipped to the target are skipped, in-flight files
   * restart their copy, and a failed file never loses its source
   * bytes (the row returns to `available` on the source location).
   */
  async runTransfer(transferId: string): Promise<void> {
    const row = await this.transfers.findById(transferId)
    if (!row || row.status === 'done') {
      return
    }
    const actor: Actor = { userId: row.userId, via: 'job' }
    const toLocation = row.toLocationId ? await this.locations.findById(row.toLocationId) : null
    if (!row.toLocationId || !toLocation) {
      await this.failTransfer(row, actor, 'The target location no longer exists.')
      return
    }

    await this.transfers.markRunning(row.userId, row.id)
    try {
      const files = await this.sourceFilesFor(row)
      const target = await this.targetBackendFor(toLocation)
      for (const file of files) {
        await this.copyOneFile(actor, row, file, target.backend, target.backendId, toLocation.id)
      }
    } catch (error) {
      await this.failTransfer(
        row,
        actor,
        error instanceof Error ? error.message : 'Transfer failed'
      )
      throw error
    }

    await db.transaction(async (trx) => {
      await this.transfers.markDone(row.userId, row.id, trx)
      if (row.disconnectLocationId) {
        await this.locations.updateStatusFrom(
          row.userId,
          row.disconnectLocationId,
          'available',
          'disconnected',
          trx
        )
      }
      await this.activity.append(
        actor,
        {
          action: 'vault_transfer.completed',
          decisionSource: 'automatic',
          result: 'success',
          service: 'vault',
          params: {
            transferId: row.id,
            ...(row.fromLocationId ? { fromLocationId: row.fromLocationId } : {}),
            ...(row.toLocationId ? { toLocationId: row.toLocationId } : {}),
            ...(row.fileId ? { fileId: row.fileId } : {}),
            ...(row.disconnectLocationId ? { disconnectLocationId: row.disconnectLocationId } : {}),
          },
        },
        trx
      )
    })
  }

  private async failTransfer(row: VaultTransfer, actor: Actor, message: string): Promise<void> {
    await db.transaction(async (trx) => {
      await this.transfers.markFailed(row.userId, row.id, message, trx)
      await this.activity.append(
        actor,
        {
          action: 'vault_transfer.failed',
          decisionSource: 'automatic',
          result: 'failed',
          service: 'vault',
          params: { transferId: row.id, error: message.slice(0, 200) },
        },
        trx
      )
    })
  }

  private async sourceFilesFor(row: VaultTransfer) {
    if (row.fileId) {
      const file = await this.vault.findFile(row.userId, row.fileId)
      if (!file || file.deletedAt) {
        return []
      }
      // Already flipped (location == target) or lost: nothing to copy.
      if (file.locationId === row.toLocationId && file.status === 'available') {
        return []
      }
      if (file.status !== 'available' && file.status !== 'transferring') {
        return []
      }
      return [file]
    }
    const inSourceAvailable = row.fromLocationId
      ? await this.vault.listAvailableForLocation(row.userId, row.fromLocationId)
      : []
    const transferringRows = row.fromLocationId
      ? await this.vault.listFilesForLocation(row.userId, row.fromLocationId)
      : []
    const inSourceTransferring = transferringRows.filter((file) => file.status === 'transferring')
    return [...inSourceTransferring, ...inSourceAvailable]
  }

  private async copyOneFile(
    actor: Actor,
    row: VaultTransfer,
    file: { id: string; userId: string; storageKey: string; status: string; deletedAt: unknown },
    targetBackend: StorageBackend,
    targetBackendId: string | null,
    toLocationId: string
  ): Promise<void> {
    const fileRow = await this.vault.findFile(file.userId, file.id)
    if (!fileRow) {
      return
    }
    const sourceBackend = await this.vaultService.backendForFile(fileRow)
    const oldKey = fileRow.storageKey
    if (fileRow.status === 'available') {
      await this.vault.markFileTransferring(fileRow.userId, fileRow.id)
    }
    const newKey = randomBytes(18).toString('hex')
    try {
      await targetBackend.putStream(newKey, sourceBackend.getStream(oldKey))
      const [sourceHash, targetHash] = [
        await this.vaultService.hashPlaintextAt(fileRow, sourceBackend, oldKey),
        await this.vaultService.hashPlaintextAt(fileRow, targetBackend, newKey),
      ]
      if (sourceHash !== targetHash) {
        await targetBackend.delete(newKey).catch(() => undefined)
        throw new VaultInvalidOperationException('Transfer verification failed.')
      }
    } catch (error) {
      await this.vault.restoreTransferringFile(fileRow.userId, fileRow.id).catch(() => undefined)
      throw error
    }

    const flipped = await db.transaction(async (trx) => {
      const ok = await this.vault.flipTransferredFile(
        fileRow.userId,
        fileRow.id,
        { locationId: toLocationId, backendId: targetBackendId, storageKey: newKey },
        // K050-R6 CAS: only flip when the row still carries the exact
        // source triple this copy was made from.
        { storageKey: oldKey, locationId: fileRow.locationId },
        trx
      )
      if (ok) {
        await this.transfers.incrementDone(fileRow.userId, row.id, trx)
      }
      return ok
    })
    if (!flipped) {
      // CAS loser (a rotation swap landed first): drop our copy and
      // restore the file to `available` on the winner's triple — the
      // conditional restore is a no-op when the winner already did.
      await targetBackend.delete(newKey).catch(() => undefined)
      await this.vault.restoreTransferringFile(fileRow.userId, fileRow.id).catch(() => undefined)
      throw new VaultInvalidOperationException('Transfer verification failed.')
    }
    // Source bytes die last, only after the verified flip landed.
    await sourceBackend.delete(oldKey).catch(() => undefined)
    void actor
  }
}
