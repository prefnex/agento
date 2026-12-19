import { inject } from '@adonisjs/core'
import db from '@adonisjs/lucid/services/db'
import i18nManager from '@adonisjs/i18n/services/main'
import logger from '@adonisjs/core/services/logger'
import type StorageLocationModel from '#models/storage_location'
import StorageLocationRepository from '#repositories/vault/storage_location_repository'
import VaultRepository from '#repositories/vault/vault_repository'
import VaultTransferRepository from '#repositories/vault/vault_transfer_repository'
import ActivityService from '#services/activity/activity_service'
import OutboundDeliveryService from '#services/channels/outbound_delivery_service'
import OutboxService from '#services/queue/outbox_service'
import type { Actor } from '#services/actor'
import UserSecretService from '#services/secrets/user_secret_service'
import VaultService from '#services/vault/vault_service'
import StorageBackendResolver, {
  GOOGLE_DRIVE_API_HOST,
  GOOGLE_TOKEN_HOST,
} from '#services/vault/storage_backend_resolver'
import { VAULT_TRANSFER_JOB_NAME } from '#services/vault/vault_transfer_service'
import StorageAuthExpiredException from '#exceptions/vault/storage_auth_expired_exception'
import StorageLocationNotFoundException from '#exceptions/vault/storage_location_not_found_exception'
import VaultInvalidOperationException from '#exceptions/vault/vault_invalid_operation_exception'
import VaultQuotaExceededException from '#exceptions/vault/vault_quota_exceeded_exception'

export interface StorageLocationResource {
  id: string
  kind: string
  label: string | null
  isDefault: boolean
  status: string
  fileCount: number
  createdAt: string
}

export interface OauthSecretOption {
  id: string
  kind: string
  label: string
  allowedHost: string
}

export interface CreateExternalLocationInput {
  accessSecretId: string
  refreshSecretId: string
}

function toResource(location: StorageLocationModel, fileCount: number): StorageLocationResource {
  return {
    id: location.id,
    kind: location.kind,
    label: location.label,
    isDefault: location.isDefault,
    status: location.status,
    fileCount,
    createdAt: location.createdAt.toISO() ?? location.createdAt.toJSDate().toISOString(),
  }
}

/**
 * Per-user storage locations (K050, VLT-10..19): the managed
 * location (auto-created, the initial default), external Drive
 * locations created from existing oauth user secrets, the
 * default switch (VLT-12), disconnect handling (VLT-16), and the
 * external-deletion sweep (VLT-17). Bytes never move here —
 * transfers are `VaultTransferService` jobs.
 */
@inject()
export default class StorageLocationService {
  constructor(
    private locations: StorageLocationRepository,
    private vault: VaultRepository,
    private transfers: VaultTransferRepository,
    private secrets: UserSecretService,
    private activity: ActivityService,
    private outbox: OutboxService,
    private outbound: OutboundDeliveryService,
    private vaultService: VaultService,
    private resolver: StorageBackendResolver
  ) {}

  async listLocations(actor: Actor): Promise<StorageLocationResource[]> {
    await this.locations.ensureManaged(actor.userId)
    const rows = await this.locations.listForUser(actor.userId)
    const resources: StorageLocationResource[] = []
    for (const row of rows) {
      resources.push(toResource(row, await this.vault.countFilesForLocation(actor.userId, row.id)))
    }
    return resources
  }

  /** Existing oauth secrets a Drive location can be created from. */
  async oauthSecretOptions(actor: Actor): Promise<OauthSecretOption[]> {
    const rows = await this.secrets.listMetadata(actor)
    return rows
      .filter((row) => row.kind === 'oauth_access' || row.kind === 'oauth_refresh')
      .map((row) => ({
        id: row.id,
        kind: row.kind,
        label: row.label,
        allowedHost: row.allowedHost,
      }))
  }

  /**
   * Create an external location from an oauth secret pair (K050;
   * the connect-OAuth flow is R39). The secrets must be the user's
   * own, of the right kinds, and host-pinned to the Drive API /
   * token endpoint respectively — anything else is refused before
   * a row exists. The pair is stored as plain uuids (no FK until
   * R38); the access secret's label names the location.
   */
  async createExternalLocation(
    actor: Actor,
    input: CreateExternalLocationInput
  ): Promise<StorageLocationResource> {
    const options = await this.oauthSecretOptions(actor)
    const access = options.find((option) => option.id === input.accessSecretId)
    const refresh = options.find((option) => option.id === input.refreshSecretId)
    if (!access || access.kind !== 'oauth_access' || !refresh || refresh.kind !== 'oauth_refresh') {
      throw new VaultInvalidOperationException(
        'A Drive location needs your own oauth access and refresh secrets.'
      )
    }
    if (access.allowedHost !== GOOGLE_DRIVE_API_HOST || refresh.allowedHost !== GOOGLE_TOKEN_HOST) {
      throw new StorageAuthExpiredException('The selected secrets are not bound to Google Drive.')
    }

    const existing = await this.locations.listForUser(actor.userId)
    if (
      existing.some((row) => row.secretAccessId === access.id && row.secretRefreshId === refresh.id)
    ) {
      throw new VaultInvalidOperationException('That Drive location already exists.')
    }

    const location = await db.transaction(async (trx) => {
      const created = await this.locations.create(
        {
          userId: actor.userId,
          kind: 'google_drive',
          label: access.label,
          secretAccessId: access.id,
          secretRefreshId: refresh.id,
        },
        trx
      )
      await this.activity.append(
        actor,
        {
          action: 'storage_location.created',
          decisionSource: 'user',
          result: 'success',
          service: 'vault',
          params: { locationId: created.id, kind: 'google_drive', label: access.label },
        },
        trx
      )
      return created
    })
    return toResource(location, 0)
  }

  /**
   * Switch the default location (VLT-12): instant, applies only to
   * files uploaded afterwards. The previous default is cleared in
   * the same transaction (the partial unique index enforces one).
   */
  async setDefaultLocation(actor: Actor, locationId: string): Promise<StorageLocationResource> {
    const managed = await this.locations.ensureManaged(actor.userId)
    const location = await this.locations.findForUser(actor.userId, locationId)
    if (!location) {
      throw new StorageLocationNotFoundException()
    }
    if (location.status !== 'available') {
      throw new VaultInvalidOperationException('That location is not available.')
    }
    await db.transaction(async (trx) => {
      await this.locations.clearDefault(actor.userId, trx)
      await this.locations.setDefault(actor.userId, location.id, trx)
      await this.activity.append(
        actor,
        {
          action: 'storage_location.default_changed',
          decisionSource: 'user',
          result: 'success',
          service: 'vault',
          params: { locationId: location.id, managedLocationId: managed.id },
        },
        trx
      )
    })
    const saved = await this.locations.findForUser(actor.userId, location.id)
    return toResource(
      saved ?? location,
      await this.vault.countFilesForLocation(actor.userId, location.id)
    )
  }

  /**
   * Disconnect an external location (VLT-16). `abandon`: files are
   * marked `missing` (rows stay listed as lost, downloads refuse),
   * the default falls back to managed, and the location is
   * `disconnected` at once. `move`: a resumable transfer to the
   * managed location starts now (default switches to managed
   * immediately so new uploads never land in a leaving location);
   * the transfer stamps the location `disconnected` on completion.
   */
  async disconnectLocation(
    actor: Actor,
    locationId: string,
    mode: 'move' | 'abandon'
  ): Promise<{ fileCount: number; transferId: string | null }> {
    const location = await this.requireLocation(actor.userId, locationId)
    if (location.kind === 'managed') {
      throw new VaultInvalidOperationException('The managed location cannot be disconnected.')
    }
    if (location.status !== 'available') {
      throw new VaultInvalidOperationException('That location is already disconnected.')
    }
    const fileCount = await this.vault.countFilesForLocation(actor.userId, location.id)
    const managed = await this.locations.ensureManaged(actor.userId)

    if (mode === 'abandon') {
      await db.transaction(async (trx) => {
        await this.vault.markFilesMissingForLocation(actor.userId, location.id, trx)
        if (location.isDefault) {
          await this.locations.clearDefault(actor.userId, trx)
          await this.locations.setDefault(actor.userId, managed.id, trx)
        }
        await this.locations.updateStatus(actor.userId, location.id, 'disconnected', trx)
        await this.activity.append(
          actor,
          {
            action: 'storage_location.disconnected',
            decisionSource: 'user',
            result: 'success',
            service: 'vault',
            params: { locationId: location.id, mode, fileCount },
          },
          trx
        )
      })
      return { fileCount, transferId: null }
    }

    // K050-R7: disconnect move-all reuses the one-active-transfer
    // rule — a second disconnect while a transfer is pending/running
    // for this user is refused instead of stacking jobs.
    const active = await this.transfers.findActiveForUser(actor.userId)
    if (active) {
      throw new VaultInvalidOperationException('Another transfer is already in progress.')
    }

    // move-all: quota pre-check (VLT-15), then enqueue the transfer.
    const moving = await this.vault.listAvailableForLocation(actor.userId, location.id)
    const movingBytes = moving.reduce((sum, file) => sum + Number(file.sizeBytes), 0)
    const { usedBytes: used, quotaBytes: quota } = await this.vaultService.usageFor(actor)
    if (quota !== null && used + movingBytes > quota) {
      throw new VaultQuotaExceededException()
    }

    const transferId = await db.transaction(async (trx) => {
      if (location.isDefault) {
        await this.locations.clearDefault(actor.userId, trx)
        await this.locations.setDefault(actor.userId, managed.id, trx)
      }
      const transfer = await this.transfers.create(
        {
          userId: actor.userId,
          fromLocationId: location.id,
          toLocationId: managed.id,
          fileId: null,
          filesTotal: moving.length,
          disconnectLocationId: location.id,
        },
        trx
      )
      await this.outbox.add(actor.userId, VAULT_TRANSFER_JOB_NAME, { transferId: transfer.id }, trx)
      await this.activity.append(
        actor,
        {
          action: 'storage_location.disconnect_started',
          decisionSource: 'user',
          result: 'success',
          service: 'vault',
          params: { locationId: location.id, mode, fileCount, transferId: transfer.id },
        },
        trx
      )
      return transfer.id
    })
    return { fileCount, transferId }
  }

  async requireLocation(userId: string, locationId: string): Promise<StorageLocationModel> {
    const location = await this.locations.findForUser(userId, locationId)
    if (!location) {
      throw new StorageLocationNotFoundException()
    }
    return location
  }

  /**
   * The daily external-deletion sweep (VLT-17): for every available
   * Drive location, each file's blob is probed; vanished blobs mark
   * the file `missing`, write the activity entry, and notify the
   * user through the outbound delivery seam (transactional
   * `security_notice` sends). An unreachable/auth-failed location
   * skips this round — detection must never mark files lost on a
   * guess.
   */
  async sweepExternalDeletions(): Promise<{
    checked: number
    missing: number
    orphansDeleted: number
  }> {
    let checked = 0
    let missing = 0
    let orphansDeleted = 0
    const locations = await this.locations.listByKind('google_drive')
    for (const location of locations) {
      if (location.status !== 'available') {
        continue
      }
      const files = await this.vault.listAvailableForLocation(location.userId, location.id)
      let backend
      try {
        backend = await this.resolver.resolveForLocation(location)
      } catch (error) {
        logger
          .use('app')
          .warn(
            { locationId: location.id, err: error },
            'External deletion sweep skipped a location (unresolved)'
          )
        continue
      }
      for (const file of files) {
        let exists: boolean
        try {
          exists = await backend.exists(file.storageKey)
        } catch (error) {
          logger
            .use('app')
            .warn(
              { locationId: location.id, fileId: file.id, err: error },
              'External deletion sweep probe failed; file kept'
            )
          continue
        }
        checked++
        if (exists) {
          continue
        }
        const marked = await db.transaction(async (trx) => {
          const ok = await this.vault.markFileMissing(file.userId, file.id, trx)
          if (ok) {
            await this.activity.append(
              { userId: file.userId, via: 'job' },
              {
                action: 'vault_file.lost',
                decisionSource: 'automatic',
                result: 'failed',
                service: 'vault',
                params: {
                  fileId: file.id,
                  fileName: file.name,
                  locationId: location.id,
                  reason: 'deleted_externally',
                },
              },
              trx
            )
          }
          return ok
        })
        if (!marked) {
          continue
        }
        missing++
        await this.notifyFileLost(file.userId, file.name)
      }

      // External orphans (K050 review): agent-owned Drive objects
      // with no live row — e.g. a post-flip source delete that
      // failed, or a rotation temp that lost its CAS — are deleted
      // once older than an hour (younger ones may be in flight).
      // Logs carry ids only, never names or content.
      try {
        const known = new Set(await this.vault.listStorageKeysForLocation(location.id))
        const now = Date.now()
        for (const object of await backend.listObjects()) {
          if (known.has(object.key)) {
            continue
          }
          const ageMs = object.lastModified ? now - object.lastModified.getTime() : null
          if (ageMs === null || ageMs < 60 * 60 * 1000) {
            continue
          }
          await backend.delete(object.key).catch(() => undefined)
          orphansDeleted++
          logger
            .use('app')
            .warn(
              { locationId: location.id, storageKey: object.key },
              'External orphan object deleted by sweep'
            )
        }
      } catch (error) {
        logger
          .use('app')
          .warn(
            { locationId: location.id, err: error },
            'External orphan cleanup skipped (list failed)'
          )
      }
    }
    return { checked, missing, orphansDeleted }
  }

  private async notifyFileLost(userId: string, fileName: string): Promise<void> {
    try {
      const identities = await this.outbound.listOutboundIdentitiesForUser(userId)
      if (identities.length === 0) {
        return
      }
      const locale = await this.locations.findUserLocale(userId)
      const text = i18nManager.locale(locale).t('vault.locations.lostNotice', { name: fileName })
      for (const identity of identities) {
        await this.outbound.send(identity, text, { kind: 'security_notice' })
      }
    } catch (error) {
      logger
        .use('app')
        .warn({ userId, err: error }, 'File-lost notification failed; activity entry kept')
    }
  }
}
