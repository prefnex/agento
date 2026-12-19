/**
 * One physical managed-storage location behind FlyDrive (K049,
 * T202 FS-01/FS-02): stream ciphertext in and out, delete, probe,
 * and enumerate. The adapter only ever sees already-encrypted bytes
 * under random storage keys (FS-04/FS-06) — all cryptography lives
 * in `VaultService`.
 */
export interface StorageBackendObject {
  key: string
  /** Last-modified time when the driver reports one, else null. */
  lastModified: Date | null
}

export interface StorageBackend {
  putStream(key: string, source: AsyncIterable<Uint8Array>): Promise<void>
  getStream(key: string): AsyncIterable<Uint8Array>
  delete(key: string): Promise<void>
  exists(key: string): Promise<boolean>
  /** Every object currently on this backend (the FS-14 sweep). */
  listObjects(): Promise<StorageBackendObject[]>
}
