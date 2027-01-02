import { inject } from '@adonisjs/core'
import db from '@adonisjs/lucid/services/db'
import type StorageBackend from '#models/storage_backend'
import type { StorageBackendKind, StorageBackendStatus } from '#models/storage_backend'
import StorageBackendRepository from '#repositories/vault/storage_backend_repository'
import VaultRepository from '#repositories/vault/vault_repository'
import ActivityService from '#services/activity/activity_service'
import {
  decryptBackendConfig,
  encryptBackendConfig,
  type LocalBackendConfig,
  type S3BackendConfig,
} from '#services/vault/storage_backend_resolver'
import type { Actor } from '#services/actor'
import StorageBackendNotFoundException from '#exceptions/vault/storage_backend_not_found_exception'
import InstanceSettingStoreService from '#services/settings/instance_setting_store_service'
import {
  VAULT_MANAGED_QUOTA_SETTING_KEY,
  VAULT_MAX_FILE_SIZE_SETTING_KEY,
  VAULT_PRIMARY_BACKEND_SETTING_KEY,
} from '#services/vault/vault_service'
import VaultInvalidOperationException from '#exceptions/vault/vault_invalid_operation_exception'

export interface VaultLimits {
  maxFileSizeBytes: number | null
  managedQuotaBytes: number | null
}

export interface StorageBackendResource {
  id: string
  name: string
  kind: string
  status: string
  weight: number
  capacityBytes: number | null
  usedBytes: number
  /** K183 (FS-11): this row is the one explicitly chosen primary backend. */
  isPrimary: boolean
  createdAt: string
}

export interface CreateStorageBackendInput {
  name: string
  kind: StorageBackendKind
  status?: StorageBackendStatus
  weight: number
  capacityBytes?: number | null
  config: LocalBackendConfig | S3BackendConfig
}

export interface UpdateStorageBackendInput {
  name?: string
  status?: StorageBackendStatus
  weight?: number
  capacityBytes?: number | null
  /**
   * Partial config overlay: provided fields replace stored ones,
   * absent fields keep the stored (encrypted) values — the admin
   * form's write-only secret fields stay blank to keep a secret.
   */
  config?: Partial<LocalBackendConfig> | Partial<S3BackendConfig>
}

async function toResource(
  backend: StorageBackend,
  vault: VaultRepository,
  primaryBackendId: string | null = null
): Promise<StorageBackendResource> {
  return {
    id: backend.id,
    name: backend.name,
    kind: backend.kind,
    status: backend.status,
    weight: backend.weight,
    capacityBytes: backend.capacityBytes === null ? null : Number(backend.capacityBytes),
    usedBytes: await vault.backendUsageBytes(backend.id),
    isPrimary: primaryBackendId !== null && backend.id === primaryBackendId,
    createdAt: backend.createdAt.toISO() ?? backend.createdAt.toJSDate().toISOString(),
  }
}

/**
 * Instance-admin management of the `storage_backends` registry
 * (K049, FS-08/FS-12): connection configs are write-only — encrypted
 * on save via the APP_KEY purpose path, never returned by any
 * transformer. Every mutation writes an activity entry.
 */
@inject()
export default class StorageBackendsService {
  constructor(
    private backends: StorageBackendRepository,
    private vault: VaultRepository,
    private activity: ActivityService,
    private settings: InstanceSettingStoreService
  ) {}

  async list(): Promise<StorageBackendResource[]> {
    const backends = await this.backends.listAll()
    const primaryBackendId = await this.getPrimaryBackendId()
    return Promise.all(backends.map((backend) => toResource(backend, this.vault, primaryBackendId)))
  }

  /** The explicitly chosen primary managed backend id (K183), or null. */
  async getPrimaryBackendId(): Promise<string | null> {
    const row = await this.settings.read(VAULT_PRIMARY_BACKEND_SETTING_KEY)
    return typeof row?.value.backendId === 'string' && row.value.backendId
      ? row.value.backendId
      : null
  }

  /**
   * Chooses the single primary managed backend (K183, FS-11): the
   * backend must exist and be `active`; the choice is one instance
   * setting, so exactly one primary exists at a time and every other
   * backend row (and the files referencing it) is preserved.
   */
  async setPrimaryBackend(actor: Actor, backendId: string): Promise<void> {
    await db.transaction(async (trx) => {
      const backend = await this.backends.findById(backendId, trx)
      if (!backend) {
        throw new StorageBackendNotFoundException()
      }
      if (backend.status !== 'active') {
        throw new VaultInvalidOperationException(
          'Only an active storage backend can be the primary backend.'
        )
      }
      await this.settings.upsert(VAULT_PRIMARY_BACKEND_SETTING_KEY, { backendId }, null, trx)
      await this.activity.append(
        actor,
        {
          action: 'admin.storage_backend_primary_set',
          service: 'vault',
          decisionSource: 'instance_admin',
          result: 'success',
          params: { backendId: backend.id, kind: backend.kind },
        },
        trx
      )
    })
  }

  async countActive(): Promise<number> {
    return this.backends.countActive()
  }

  /** Stored vault limits (K049-R3): null = the code default applies. */
  async getLimits(): Promise<VaultLimits> {
    const readBytes = async (key: string): Promise<number | null> => {
      const row = await this.settings.read(key)
      const bytes = row?.value.bytes
      return typeof bytes === 'number' && Number.isFinite(bytes) && bytes > 0
        ? Math.floor(bytes)
        : null
    }
    return {
      maxFileSizeBytes: await readBytes(VAULT_MAX_FILE_SIZE_SETTING_KEY),
      managedQuotaBytes: await readBytes(VAULT_MANAGED_QUOTA_SETTING_KEY),
    }
  }

  /**
   * Writes the vault limits (K049-R3): a provided positive value
   * upserts `{bytes}`; blank/absent clears the row back to default.
   */
  async setVaultLimits(
    actor: Actor,
    input: { maxFileSizeBytes?: number | null; managedQuotaBytes?: number | null }
  ): Promise<VaultLimits> {
    await db.transaction(async (trx) => {
      const apply = async (key: string, bytes: number | null | undefined) => {
        if (bytes === undefined) {
          return
        }
        if (bytes === null || bytes <= 0) {
          await this.settings.remove(key, trx)
        } else {
          await this.settings.upsert(key, { bytes: Math.floor(bytes) }, null, trx)
        }
      }
      await apply(VAULT_MAX_FILE_SIZE_SETTING_KEY, input.maxFileSizeBytes)
      await apply(VAULT_MANAGED_QUOTA_SETTING_KEY, input.managedQuotaBytes)
      await this.activity.append(
        actor,
        {
          action: 'admin.vault_limits_updated',
          service: 'vault',
          decisionSource: 'user',
          result: 'success',
          params: {
            maxFileSizeBytes: input.maxFileSizeBytes ?? -1,
            managedQuotaBytes: input.managedQuotaBytes ?? -1,
          },
        },
        trx
      )
    })
    return this.getLimits()
  }

  async create(actor: Actor, input: CreateStorageBackendInput): Promise<StorageBackendResource> {
    const created = await db.transaction(async (trx) => {
      const backend = await this.backends.create(
        {
          name: input.name,
          kind: input.kind,
          configEncrypted: encryptBackendConfig(input.config),
          status: input.status ?? 'active',
          weight: input.weight,
          capacityBytes: input.capacityBytes ?? null,
        },
        trx
      )
      await this.activity.append(
        actor,
        {
          action: 'admin.storage_backend_created',
          service: 'vault',
          decisionSource: 'user',
          result: 'success',
          params: { backendId: backend.id, kind: backend.kind },
        },
        trx
      )
      return backend
    })
    return toResource(created, this.vault)
  }

  async update(
    actor: Actor,
    id: string,
    input: UpdateStorageBackendInput
  ): Promise<StorageBackendResource> {
    const updated = await db.transaction(async (trx) => {
      const backend = await this.backends.update(
        id,
        {
          ...(input.name !== undefined ? { name: input.name } : {}),
          ...(input.status !== undefined ? { status: input.status } : {}),
          ...(input.weight !== undefined ? { weight: input.weight } : {}),
          ...(input.capacityBytes !== undefined ? { capacityBytes: input.capacityBytes } : {}),
          ...(input.config !== undefined
            ? {
                configEncrypted: encryptBackendConfig(await this.mergedConfig(id, input.config)),
              }
            : {}),
        },
        trx
      )
      if (!backend) {
        throw new StorageBackendNotFoundException()
      }
      await this.activity.append(
        actor,
        {
          action: 'admin.storage_backend_updated',
          service: 'vault',
          decisionSource: 'user',
          result: 'success',
          params: { backendId: backend.id, kind: backend.kind },
        },
        trx
      )
      return backend
    })
    return toResource(updated, this.vault)
  }

  private async mergedConfig(
    id: string,
    partial: Partial<LocalBackendConfig> | Partial<S3BackendConfig>
  ): Promise<LocalBackendConfig | S3BackendConfig> {
    const existing = await this.backends.findById(id)
    if (!existing) {
      throw new StorageBackendNotFoundException()
    }
    const stored = decryptBackendConfig<Record<string, unknown>>(existing.configEncrypted)
    const overlay = Object.fromEntries(
      Object.entries(partial).filter(([, value]) => value !== undefined)
    )
    return { ...stored, ...overlay } as LocalBackendConfig | S3BackendConfig
  }
}
