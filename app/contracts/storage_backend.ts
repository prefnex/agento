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

/**
 * Token source for an external location (K050, FS-03): the adapter
 * never sees secret ids or the secrets store — the resolver builds
 * this from the location's oauth user secrets. `refreshAccessToken`
 * performs ONE refresh (token endpoint call + re-encrypted write-back)
 * and returns the fresh access token; it throws
 * `StorageAuthExpiredException` when refresh is impossible.
 */
export interface StorageTokenSource {
  accessToken(): Promise<string>
  refreshAccessToken(): Promise<string>
}

/** Minimal fetch surface the Drive adapter needs (fakeable in tests). */
export interface DriveFetchInit {
  method?: string
  headers?: Record<string, string>
  body?: unknown
}

export interface DriveFetchResponse {
  status: number
  headers: { get(name: string): string | null }
  body: unknown
  json(): Promise<unknown>
  text(): Promise<string>
}

export type DriveFetch = (url: string, init?: DriveFetchInit) => Promise<DriveFetchResponse>

export interface StorageQuota {
  limitBytes: number | null
  usageBytes: number | null
}

/** A backend that can also report its provider quota (VLT-15 checks). */
export interface StorageBackendWithQuota extends StorageBackend {
  quota(): Promise<StorageQuota>
}
