import { inject } from '@adonisjs/core'
import type { VaultFileAddress, VaultFileBytesStore } from '#services/keys/vault_file_bytes_store'
import StorageBackendResolver from '#services/vault/storage_backend_resolver'

/**
 * The K049 replacement for K048's managed-local default binding:
 * every read/write/delete resolves the file's own `backend_id`
 * (FS-09) to its FlyDrive-backed StorageBackend, so rotation
 * (ENC-21) re-encrypts objects on whatever disk they actually live
 * on. Pre-K049 rows (`backendId` null) fall back to the managed
 * local disk — the same root the K048 store used.
 */
@inject()
export default class BackendVaultFileBytesStore implements VaultFileBytesStore {
  constructor(private resolver: StorageBackendResolver) {}

  private async backendFor(address: VaultFileAddress) {
    if (address.backendId) {
      return this.resolver.resolveById(address.backendId)
    }
    // K049-R1: null-backend rows resolve to the earliest local backend.
    return this.resolver.defaultLocalBackend()
  }

  async *read(address: VaultFileAddress): AsyncIterable<Uint8Array> {
    const backend = await this.backendFor(address)
    yield* backend.getStream(address.storageKey)
  }

  async write(address: VaultFileAddress, chunks: AsyncIterable<Uint8Array>): Promise<void> {
    const backend = await this.backendFor(address)
    await backend.putStream(address.storageKey, chunks)
  }

  async delete(address: VaultFileAddress): Promise<void> {
    const backend = await this.backendFor(address)
    await backend.delete(address.storageKey)
  }
}
