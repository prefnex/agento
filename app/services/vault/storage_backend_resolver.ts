import { access, readdir, stat } from 'node:fs/promises'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { Readable } from 'node:stream'
import { inject } from '@adonisjs/core'
import encryption from '@adonisjs/core/services/encryption'
import app from '@adonisjs/core/services/app'
import { Disk, DriveFile } from '@adonisjs/drive'
import { S3Driver } from '@adonisjs/drive/drivers/s3'
import type { S3DriverOptions } from '@adonisjs/drive/drivers/s3/types'
import GoogleDriveBackendFactory from '#contracts/google_drive_backend_factory'
import type {
  DriveFetch,
  StorageBackend,
  StorageBackendObject,
  StorageBackendWithQuota,
  StorageTokenSource,
} from '#contracts/storage_backend'
import type StorageBackendModel from '#models/storage_backend'
import type StorageLocation from '#models/storage_location'
import StorageAuthExpiredException from '#exceptions/vault/storage_auth_expired_exception'
import StorageBackendRepository from '#repositories/vault/storage_backend_repository'
import { LocalVaultFileBytesStore } from '#services/keys/vault_file_bytes_store'
import UserSecretService from '#services/secrets/user_secret_service'
import env from '#start/env'

/** Purpose bound into every backend-config ciphertext (FS-12). */
export const STORAGE_BACKEND_CONFIG_PURPOSE = 'storage_backends.config'

export interface LocalBackendConfig {
  location?: string
}

export interface S3BackendConfig {
  region: string
  bucket: string
  accessKeyId: string
  secretAccessKey: string
  endpoint?: string
  forcePathStyle?: boolean
  /** R2: default false — ACL headers break R2/MinIO/default AWS buckets. */
  supportsACL?: boolean
}

export function encryptBackendConfig(config: LocalBackendConfig | S3BackendConfig): Buffer {
  return Buffer.from(
    encryption.encrypt(JSON.stringify(config), undefined, STORAGE_BACKEND_CONFIG_PURPOSE),
    'utf8'
  )
}

export function decryptBackendConfig<T extends object>(encrypted: Buffer): T {
  const plaintext = encryption.decrypt<string>(
    encrypted.toString('utf8'),
    STORAGE_BACKEND_CONFIG_PURPOSE
  )
  if (!plaintext) {
    throw new Error('Failed to decrypt stored storage backend config')
  }
  return JSON.parse(plaintext) as T
}

/**
 * The managed-local root for one backend (K049-R1): every local
 * backend owns a `<root>/<backendId>/` subdirectory — explicit
 * `location` or the default vault dir — so two local backends can
 * never share (and reconcile away) each other's objects.
 */
export function localBackendRoot(config: LocalBackendConfig, backendId: string): string {
  const base =
    config.location ??
    process.env.VAULT_STORAGE_DIR ??
    join(fileURLToPath(app.appRoot), 'storage', 'vault')
  return join(base, backendId)
}

/**
 * The FlyDrive S3 driver options for one backend config (K049-R2):
 * the construction seam the tests assert against. `supportsACL`
 * defaults to false (private-by-bucket-policy objects).
 */
export function buildS3DriverOptions(config: S3BackendConfig): S3DriverOptions {
  return {
    region: config.region,
    bucket: config.bucket,
    visibility: 'private',
    supportsACL: config.supportsACL ?? false,
    credentials: {
      accessKeyId: config.accessKeyId,
      secretAccessKey: config.secretAccessKey,
    },
    ...(config.endpoint ? { endpoint: config.endpoint } : {}),
    ...(config.forcePathStyle !== undefined ? { forcePathStyle: config.forcePathStyle } : {}),
  }
}

async function* nodeStreamToAsyncIterable(stream: Readable): AsyncIterable<Uint8Array> {
  for await (const chunk of stream) {
    yield chunk as Uint8Array
  }
}

/**
 * The local arm (FS-02): FlyDrive's fs driver conceptually, but
 * writes go through K048's hardened `LocalVaultFileBytesStore`
 * (temp sibling, fsync, atomic rename) so a crashed write never
 * leaves a torn object at the final key. Reads/exists/list are
 * plain filesystem operations under the same single-segment keys.
 */
class LocalStorageBackend implements StorageBackend {
  private store: LocalVaultFileBytesStore

  constructor(private root: string) {
    this.store = new LocalVaultFileBytesStore(root)
  }

  putStream(key: string, source: AsyncIterable<Uint8Array>): Promise<void> {
    return this.store.write({ backendId: null, storageKey: key }, source)
  }

  getStream(key: string): AsyncIterable<Uint8Array> {
    return this.store.read({ backendId: null, storageKey: key })
  }

  delete(key: string): Promise<void> {
    return this.store.delete({ backendId: null, storageKey: key })
  }

  async exists(key: string): Promise<boolean> {
    try {
      await access(join(this.root, key))
      return true
    } catch {
      return false
    }
  }

  async listObjects(): Promise<StorageBackendObject[]> {
    let keys: string[]
    try {
      keys = await readdir(this.root)
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === 'ENOENT') {
        return []
      }
      throw error
    }
    return Promise.all(
      keys.map(async (key) => {
        try {
          const info = await stat(join(this.root, key))
          return { key, lastModified: info.mtime }
        } catch {
          return { key, lastModified: null }
        }
      })
    )
  }
}

/** The S3 arm (FS-02): a FlyDrive `Disk` over a per-row `S3Driver`. */
class FlyDriveStorageBackend implements StorageBackend {
  constructor(private disk: Disk) {}

  async putStream(key: string, source: AsyncIterable<Uint8Array>): Promise<void> {
    await this.disk.putStream(key, Readable.from(source))
  }

  getStream(key: string): AsyncIterable<Uint8Array> {
    const disk = this.disk
    return (async function* () {
      const stream = await disk.getStream(key)
      yield* nodeStreamToAsyncIterable(stream)
    })()
  }

  delete(key: string): Promise<void> {
    return this.disk.delete(key)
  }

  exists(key: string): Promise<boolean> {
    return this.disk.exists(key)
  }

  async listObjects(): Promise<StorageBackendObject[]> {
    const objects: StorageBackendObject[] = []
    let paginationToken: string | undefined
    do {
      const page = await this.disk.listAll('', { recursive: true, paginationToken })
      for (const object of page.objects) {
        if (object instanceof DriveFile) {
          let lastModified: Date | null = null
          try {
            const snapshot = await object.toSnapshot()
            lastModified = snapshot.lastModified ? new Date(snapshot.lastModified) : null
          } catch {
            lastModified = null
          }
          objects.push({ key: object.key, lastModified })
        }
      }
      paginationToken = page.paginationToken
    } while (paginationToken)
    return objects
  }
}

function buildBackend(backend: StorageBackendModel): StorageBackend {
  if (backend.kind === 'local') {
    const config = decryptBackendConfig<LocalBackendConfig>(backend.configEncrypted)
    return new LocalStorageBackend(localBackendRoot(config, backend.id))
  }
  const config = decryptBackendConfig<S3BackendConfig>(backend.configEncrypted)
  return new FlyDriveStorageBackend(new Disk(new S3Driver(buildS3DriverOptions(config))))
}

/**
 * Resolves one `storage_backends` row to a live `StorageBackend`
 * (K049, FS-01/FS-08): drivers are constructed per row — FlyDrive
 * disks are not limited to the static `config/drive.ts` registry,
 * so an admin-added bucket needs no code change and no restart.
 * Instances are cached per backend id + config fingerprint, so a
 * config edit takes effect on the next resolve.
 */
/** Drive API host the access secret is pinned to (SCR-04). */
export const GOOGLE_DRIVE_API_HOST = 'www.googleapis.com'
/** Google token endpoint host the refresh secret is pinned to. */
export const GOOGLE_TOKEN_HOST = 'oauth2.googleapis.com'
const GOOGLE_TOKEN_URL = 'https://oauth2.googleapis.com/token'

@inject()
export default class StorageBackendResolver {
  private cache = new Map<string, { fingerprint: string; backend: StorageBackend }>()

  constructor(
    private backends: StorageBackendRepository,
    private driveFactory: GoogleDriveBackendFactory,
    private secrets: UserSecretService
  ) {}

  async resolve(backend: StorageBackendModel): Promise<StorageBackend> {
    // The env root is part of the fingerprint: a changed
    // VAULT_STORAGE_DIR (tests) must not reuse a cached local disk
    // rooted at the previous directory.
    const fingerprint = `${backend.configEncrypted.toString('hex')}:${process.env.VAULT_STORAGE_DIR ?? ''}:${backend.id}`
    const cached = this.cache.get(backend.id)
    if (cached && cached.fingerprint === fingerprint) {
      return cached.backend
    }
    const resolved = buildBackend(backend)
    this.cache.set(backend.id, { fingerprint, backend: resolved })
    return resolved
  }

  async resolveById(backendId: string): Promise<StorageBackend> {
    const backend = await this.backends.findById(backendId)
    if (!backend) {
      throw new Error(`Unknown storage backend ${backendId}`)
    }
    return this.resolve(backend)
  }

  /**
   * The default local backend (K049-R1): the earliest-created local
   * row owns null-backend files (pre-K049 rows and rows whose backend
   * was deleted, which SET NULLs `backend_id`) — for both reads and
   * the reconciler's known-set. Falls back to a legacy flat root
   * only when no local row exists at all.
   */
  async defaultLocalBackend(): Promise<StorageBackend> {
    const earliest = await this.earliestLocalBackend()
    if (earliest) {
      return this.resolve(earliest)
    }
    return new LocalStorageBackend(localBackendRoot({}, 'default'))
  }

  async earliestLocalBackend(): Promise<StorageBackendModel | null> {
    const all = await this.backends.listAll()
    return all.find((backend) => backend.kind === 'local') ?? null
  }

  /**
   * Test seam (K050): every Drive HTTP call — API and token endpoint
   * alike — goes through this fetch until restored with null.
   */
  private driveFetchOverride: DriveFetch | null = null

  setDriveFetchForTesting(fetchFn: DriveFetch | null): void {
    this.driveFetchOverride = fetchFn
    this.cache = new Map([...this.cache].filter(([id]) => !id.startsWith('location:')))
  }

  private driveFetch(): DriveFetch {
    return this.driveFetchOverride ?? (globalThis.fetch as DriveFetch).bind(globalThis)
  }

  /**
   * The token source for one Drive location (K050): the ACCESS
   * secret resolves against `www.googleapis.com` (the Drive API
   * host) and the REFRESH secret against `oauth2.googleapis.com`
   * (the token endpoint) — each secret is host-pinned by K041, so
   * each resolution names its own host. Refresh posts the stored
   * refresh token with the instance OAuth client (env
   * `GOOGLE_OAUTH_CLIENT_ID`/`GOOGLE_OAUTH_CLIENT_SECRET`) and
   * writes the new access token back through the secrets rotation
   * path (re-encrypted into the same row). Missing client config or
   * missing secrets surface as typed `StorageAuthExpiredException`.
   */
  private tokenSourceFor(location: StorageLocation): StorageTokenSource {
    const resolver = this
    return {
      async accessToken(): Promise<string> {
        if (!location.secretAccessId) {
          throw new StorageAuthExpiredException('No Drive access token is stored.')
        }
        return resolver.secrets.resolveForTool(
          location.userId,
          location.secretAccessId,
          GOOGLE_DRIVE_API_HOST
        )
      },
      async refreshAccessToken(): Promise<string> {
        const clientId = env.get('GOOGLE_OAUTH_CLIENT_ID')
        const clientSecret = env.get('GOOGLE_OAUTH_CLIENT_SECRET')
        if (!location.secretRefreshId || !location.secretAccessId) {
          throw new StorageAuthExpiredException('No Drive refresh token is stored.')
        }
        if (!clientId || !clientSecret) {
          throw new StorageAuthExpiredException(
            'Google OAuth client is not configured on this instance.'
          )
        }
        const refreshToken = await resolver.secrets.resolveForTool(
          location.userId,
          location.secretRefreshId,
          GOOGLE_TOKEN_HOST
        )
        const body = new URLSearchParams({
          grant_type: 'refresh_token',
          refresh_token: refreshToken,
          client_id: clientId,
          client_secret: clientSecret.release(),
        })
        let response
        try {
          response = await resolver.driveFetch()(GOOGLE_TOKEN_URL, {
            method: 'POST',
            headers: { 'content-type': 'application/x-www-form-urlencoded' },
            body: body.toString(),
          })
        } catch {
          throw new StorageAuthExpiredException()
        }
        if (response.status !== 200) {
          throw new StorageAuthExpiredException()
        }
        const data = (await response.json()) as { access_token?: string }
        if (!data.access_token) {
          throw new StorageAuthExpiredException()
        }
        await resolver.secrets.rotateValue(
          { userId: location.userId, via: 'job' },
          location.secretAccessId,
          data.access_token
        )
        return data.access_token
      },
    }
  }

  /**
   * Resolves one external `storage_locations` row to its Drive
   * backend (K050, FS-03): constructed per location through the
   * factory contract, cached per location id + secret fingerprint
   * so a token rotation takes effect on the next resolve.
   */
  async resolveForLocation(location: StorageLocation): Promise<StorageBackendWithQuota> {
    if (location.kind !== 'google_drive') {
      throw new Error(`Storage location ${location.id} is not external`)
    }
    const fingerprint = `${location.secretAccessId ?? ''}:${location.secretRefreshId ?? ''}`
    const cacheKey = `location:${location.id}`
    const cached = this.cache.get(cacheKey)
    if (cached && cached.fingerprint === fingerprint) {
      return cached.backend as StorageBackendWithQuota
    }
    const backend = this.driveFactory.create({
      tokenSource: this.tokenSourceFor(location),
      fetchFn: this.driveFetch(),
    })
    this.cache.set(cacheKey, { fingerprint, backend })
    return backend
  }
}
