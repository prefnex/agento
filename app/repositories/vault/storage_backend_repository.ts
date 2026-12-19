import type { TransactionClientContract } from '@adonisjs/lucid/types/database'
import StorageBackend, {
  type StorageBackendKind,
  type StorageBackendStatus,
} from '#models/storage_backend'

export interface CreateStorageBackendData {
  name: string
  kind: StorageBackendKind
  configEncrypted: Buffer
  status: StorageBackendStatus
  weight: number
  capacityBytes: number | null
}

export interface UpdateStorageBackendData {
  name?: string
  status?: StorageBackendStatus
  weight?: number
  capacityBytes?: number | null
  /** Null keeps the stored config (write-only secrets, FS-12). */
  configEncrypted?: Buffer
}

/**
 * Owns every `storage_backends` query (T204): the registry is
 * instance-level (no owner), so reads are unscoped by design and
 * writes are instance-admin-gated at the controller. The encrypted
 * config never leaves through a transformer (FS-12) — only this
 * repository and the resolver decrypt it.
 */
export default class StorageBackendRepository {
  listAll(trx?: TransactionClientContract): Promise<StorageBackend[]> {
    return StorageBackend.query({ client: trx }).orderBy('created_at', 'asc').exec()
  }

  findById(id: string, trx?: TransactionClientContract): Promise<StorageBackend | null> {
    return StorageBackend.query({ client: trx }).where('id', id).first()
  }

  /** Backends a new file may land on (FS-10): `active` only. */
  listActive(trx?: TransactionClientContract): Promise<StorageBackend[]> {
    return StorageBackend.query({ client: trx })
      .where('status', 'active')
      .orderBy('created_at', 'asc')
      .exec()
  }

  async countActive(trx?: TransactionClientContract): Promise<number> {
    const row = await StorageBackend.query({ client: trx })
      .where('status', 'active')
      .count('* as total')
      .first()
    return Number(row?.$extras.total ?? 0)
  }

  create(data: CreateStorageBackendData, trx?: TransactionClientContract): Promise<StorageBackend> {
    return StorageBackend.create(
      {
        name: data.name,
        kind: data.kind,
        configEncrypted: data.configEncrypted,
        status: data.status,
        weight: data.weight,
        capacityBytes: data.capacityBytes,
      },
      { client: trx }
    )
  }

  async update(
    id: string,
    data: UpdateStorageBackendData,
    trx?: TransactionClientContract
  ): Promise<StorageBackend | null> {
    const backend = await this.findById(id, trx)
    if (!backend) {
      return null
    }
    backend.merge({
      ...(data.name !== undefined ? { name: data.name } : {}),
      ...(data.status !== undefined ? { status: data.status } : {}),
      ...(data.weight !== undefined ? { weight: data.weight } : {}),
      ...(data.capacityBytes !== undefined ? { capacityBytes: data.capacityBytes } : {}),
      ...(data.configEncrypted !== undefined ? { configEncrypted: data.configEncrypted } : {}),
    })
    if (trx) {
      backend.useTransaction(trx)
    }
    await backend.save()
    return backend
  }
}
