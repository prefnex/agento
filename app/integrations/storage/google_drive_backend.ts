import { createWriteStream } from 'node:fs'
import { mkdtemp, open, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import GoogleDriveBackendFactory from '#contracts/google_drive_backend_factory'
import type {
  DriveFetch,
  DriveFetchResponse,
  StorageBackendObject,
  StorageBackendWithQuota,
  StorageQuota,
  StorageTokenSource,
} from '#contracts/storage_backend'
import StorageAuthExpiredException from '#exceptions/vault/storage_auth_expired_exception'
import StorageLocationUnavailableException from '#exceptions/vault/storage_location_unavailable_exception'

/**
 * Google Drive adapter (K050, T202 FS-03/FS-04/FS-06): the official
 * Drive API v3 behind the FS-01 `StorageBackend` contract. Ciphertext
 * in/out ONLY — this module imports no key/crypto service and cannot
 * decrypt (FS-04 direction enforced by construction). Objects are
 * named by our random storage keys and scoped with
 * `appProperties {agentoVault: '1'}` so listings never mix with the
 * user's own Drive files.
 *
 * Assumed Drive v3 protocol (documented behavior):
 * - Resumable upload: `POST /upload/drive/v3/files?uploadType=resumable`
 *   with a JSON metadata body returns a session URI in `Location`;
 *   chunks follow as PUTs with `Content-Range: bytes <start>-<end>/<total|*>`
 *   (all chunks but the last are multiples of 256 KiB — we send 8 MiB
 *   chunks), answered `308` until the final chunk answers `200`.
 * - Download: `GET /files/{id}?alt=media` streams the bytes.
 * - Lookup by our key: `files.list` with
 *   `name = '<key>' and appProperties has { key='agentoVault' and value='1' } and trashed = false`.
 * - Quota: `GET /about?fields=storageQuota`.
 * - Resumable completion (K050-R2): the ciphertext stream is spooled
 *   to a temp file first so the exact total is known; chunks carry
 *   `Content-Range: bytes <start>-<end>/<total>` (non-final chunks are
 *   256 KiB multiples — we send 8 MiB), non-final answers are `308`
 *   with a `Range` header whose end advances our offset (a missing
 *   slice is resent from the spool), and ONLY the final chunk may
 *   answer `200`/`201` — anything else on the final chunk is a typed
 *   unavailable failure, never a silent success. A zero-byte stream
 *   is one PUT with a wildcard Content-Range over byte 0 and
 *   `Content-Length: 0`.
 *
 * Auth: every call carries the access token from the injected
 * `StorageTokenSource`; a single 401 triggers ONE refresh through
 * that source and one retry — never a loop. A second 401 (or a
 * failed refresh) surfaces as `StorageAuthExpiredException`;
 * network/429/5xx failures surface as
 * `StorageLocationUnavailableException` (VLT-18).
 */
const DRIVE_API_BASE = 'https://www.googleapis.com/drive/v3'
const UPLOAD_BASE = 'https://www.googleapis.com/upload/drive/v3'
const CHUNK_BYTES = 8 * 1024 * 1024
const APP_PROPERTY_QUERY = "appProperties has { key='agentoVault' and value='1' }"

interface DriveFileMeta {
  id?: string
  name?: string
  size?: string
  modifiedTime?: string
  trashed?: boolean
}

function escapeQueryValue(value: string): string {
  return value.replaceAll('\\', '\\\\').replaceAll("'", "\\'")
}

async function* bodyToAsyncIterable(body: unknown): AsyncIterable<Uint8Array> {
  if (body === null || body === undefined) {
    return
  }
  if (typeof (body as AsyncIterable<Uint8Array>)[Symbol.asyncIterator] === 'function') {
    yield* body as AsyncIterable<Uint8Array>
    return
  }
  const reader = (body as ReadableStream<Uint8Array>).getReader?.()
  if (reader) {
    for (;;) {
      const { done, value } = await reader.read()
      if (done) {
        return
      }
      if (value) {
        yield value
      }
    }
  }
  const buffer = body as Uint8Array
  yield buffer
}

export class GoogleDriveBackend implements StorageBackendWithQuota {
  private fileIdByKey = new Map<string, string>()

  constructor(
    private tokenSource: StorageTokenSource,
    private fetchFn: DriveFetch = (globalThis.fetch as DriveFetch).bind(globalThis)
  ) {}

  /** One authed call with the single-refresh-then-retry rule. */
  private async callToken<T>(
    operation: (token: string) => Promise<{ response: DriveFetchResponse; value: T }>
  ): Promise<T> {
    let token = await this.accessTokenOrAuthExpired()
    const first = await operation(token)
    if (first.response.status !== 401) {
      return first.value
    }
    token = await this.tokenSource
      .refreshAccessToken()
      .catch(() => Promise.reject(new StorageAuthExpiredException()))
    const second = await operation(token)
    if (second.response.status === 401) {
      throw new StorageAuthExpiredException()
    }
    return second.value
  }

  private async accessTokenOrAuthExpired(): Promise<string> {
    try {
      return await this.tokenSource.accessToken()
    } catch {
      throw new StorageAuthExpiredException()
    }
  }

  private async request(
    url: string,
    init: DriveFetchInitLike,
    token: string
  ): Promise<DriveFetchResponse> {
    try {
      return await this.fetchFn(url, {
        ...init,
        headers: { ...(init.headers ?? {}), authorization: `Bearer ${token}` },
      })
    } catch {
      throw new StorageLocationUnavailableException('The storage location is unreachable.')
    }
  }

  private assertOk(response: DriveFetchResponse, allowed: number[]): void {
    if (!allowed.includes(response.status)) {
      if (response.status === 401) {
        throw new StorageAuthExpiredException()
      }
      throw new StorageLocationUnavailableException(
        `The storage location answered ${response.status}.`
      )
    }
  }

  /**
   * Resolve our storage key to a Drive file id (K050-R4/R5). The
   * in-memory id cache is only a download/delete shortcut — a stale
   * cached id surfaces as a real Drive 404 there, handled per
   * operation. `exists()` passes `fresh` to bypass the cache and
   * revalidate against Drive on every call. Any non-200 (other than
   * the single-401-refresh path in `callToken`) is a typed
   * unavailable error; a 200 with an empty list is the ONLY
   * not-found signal.
   */
  private async findFileId(key: string, fresh = false): Promise<string | null> {
    if (!fresh) {
      const cached = this.fileIdByKey.get(key)
      if (cached) {
        return cached
      }
    }
    const query = `name = '${escapeQueryValue(key)}' and ${APP_PROPERTY_QUERY} and trashed = false`
    const url =
      `${DRIVE_API_BASE}/files?` +
      new URLSearchParams({ q: query, fields: 'files(id,name)', spaces: 'drive' })
    const id = await this.callToken(async (token) => {
      const response = await this.request(url, { method: 'GET' }, token)
      if (response.status === 401) {
        return { response, value: null }
      }
      if (response.status !== 200) {
        throw new StorageLocationUnavailableException(
          `The storage location answered ${response.status}.`
        )
      }
      const data = (await response.json()) as { files?: DriveFileMeta[] }
      const found = data.files?.find((file) => file.name === key)?.id ?? null
      return { response, value: found }
    })
    if (id) {
      this.fileIdByKey.set(key, id)
    } else {
      this.fileIdByKey.delete(key)
    }
    return id
  }

  async putStream(key: string, source: AsyncIterable<Uint8Array>): Promise<void> {
    // K050-R2: spool the ciphertext to a temp FILE (disk, not memory)
    // so the exact total is known before the resumable session
    // starts; chunks then carry known totals and a missing slice
    // after a partial 308 can be resent from the spool.
    const spoolDir = await mkdtemp(join(tmpdir(), 'agento-drive-'))
    const spoolPath = join(spoolDir, 'blob')
    try {
      const total = await this.spoolToFile(source, spoolPath)
      const sessionUri = await this.initiateUpload(key, total)
      await this.sendSpooledChunks(sessionUri, spoolPath, total)
      this.fileIdByKey.delete(key)
    } finally {
      await rm(spoolDir, { recursive: true, force: true }).catch(() => undefined)
    }
  }

  private async spoolToFile(source: AsyncIterable<Uint8Array>, spoolPath: string): Promise<number> {
    const stream = createWriteStream(spoolPath)
    const {
      promise: finished,
      resolve: resolveFinished,
      reject: rejectFinished,
    } = Promise.withResolvers<void>()
    stream.once('finish', resolveFinished)
    stream.once('error', rejectFinished)
    finished.catch(() => undefined)
    let total = 0
    try {
      for await (const piece of source) {
        total += piece.length
        if (!stream.write(piece)) {
          const { promise: drained, resolve: resolveDrained } = Promise.withResolvers<void>()
          stream.once('drain', resolveDrained)
          await Promise.race([drained, finished])
        }
      }
      stream.end()
      await finished
      return total
    } catch (error) {
      stream.destroy()
      throw error
    }
  }

  private async initiateUpload(key: string, total: number): Promise<string> {
    const sessionUri = await this.callToken(async (token) => {
      const response = await this.request(
        `${UPLOAD_BASE}/files?uploadType=resumable`,
        {
          method: 'POST',
          headers: {
            'content-type': 'application/json; charset=UTF-8',
            'x-upload-content-type': 'application/octet-stream',
            'x-upload-content-length': String(total),
          },
          body: JSON.stringify({ name: key, appProperties: { agentoVault: '1' } }),
        },
        token
      )
      const location = response.headers.get('location')
      return {
        response,
        value: response.status === 200 && location ? location : null,
      }
    })
    if (!sessionUri) {
      throw new StorageLocationUnavailableException('The upload could not start.')
    }
    return sessionUri
  }

  private async sendSpooledChunks(
    sessionUri: string,
    spoolPath: string,
    total: number
  ): Promise<void> {
    const handle = await open(spoolPath, 'r')
    try {
      if (total === 0) {
        // Zero-byte Drive resumable upload: one PUT, wildcard range
        // over zero bytes, empty body; completion requires 200/201.
        const response = await this.putChunk(sessionUri, {
          range: 'bytes */0',
          body: new Uint8Array(0),
        })
        this.assertFinalChunkResponse(response)
        return
      }
      let offset = 0
      while (offset < total) {
        const length = Math.min(CHUNK_BYTES, total - offset)
        const isFinal = offset + length >= total
        const chunk = new Uint8Array(length)
        const { bytesRead } = await handle.read(chunk, 0, length, offset)
        if (bytesRead !== length) {
          throw new StorageLocationUnavailableException('The upload spool is incomplete.')
        }
        const response = await this.putChunk(sessionUri, {
          range: `bytes ${offset}-${offset + length - 1}/${total}`,
          body: chunk,
        })
        if (response.status === 308) {
          if (isFinal) {
            throw new StorageLocationUnavailableException(
              'The upload did not complete on its final chunk.'
            )
          }
          offset = this.advanceFromRange(response, offset, offset + length - 1)
          continue
        }
        if (response.status === 200 || response.status === 201) {
          if (!isFinal) {
            throw new StorageLocationUnavailableException(
              'The upload completed before all bytes were sent.'
            )
          }
          return
        }
        if (response.status === 401) {
          throw new StorageAuthExpiredException()
        }
        throw new StorageLocationUnavailableException(
          `The upload chunk was refused (${response.status}).`
        )
      }
    } finally {
      await handle.close()
    }
  }

  private assertFinalChunkResponse(response: DriveFetchResponse): void {
    if (response.status === 401) {
      throw new StorageAuthExpiredException()
    }
    if (response.status !== 200 && response.status !== 201) {
      throw new StorageLocationUnavailableException(
        `The upload did not complete (${response.status}).`
      )
    }
  }

  /** Next offset from a 308 `Range: bytes=0-<end>` header (K050-R2). */
  private advanceFromRange(
    response: DriveFetchResponse,
    sentStart: number,
    sentEnd: number
  ): number {
    const range = response.headers.get('range') ?? response.headers.get('content-range')
    const match = range?.match(/^bytes=(\d+)-(\d+)$/)
    if (match) {
      const next = Number(match[2]) + 1
      if (next <= sentStart) {
        throw new StorageLocationUnavailableException('The upload made no progress.')
      }
      return next
    }
    void sentStart
    return sentEnd + 1
  }

  /** One chunk PUT with the single-refresh-then-retry auth rule. */
  private async putChunk(
    sessionUri: string,
    chunk: { range: string; body: Uint8Array }
  ): Promise<DriveFetchResponse> {
    let retried401 = false
    for (;;) {
      const token = retried401
        ? await this.tokenSource
            .refreshAccessToken()
            .catch(() => Promise.reject(new StorageAuthExpiredException()))
        : await this.accessTokenOrAuthExpired()
      const response = await this.request(
        sessionUri,
        {
          method: 'PUT',
          headers: {
            'content-length': String(chunk.body.length),
            'content-range': chunk.range,
          },
          body: chunk.body,
        },
        token
      )
      if (response.status === 401 && !retried401) {
        retried401 = true
        continue
      }
      return response
    }
  }

  getStream(key: string): AsyncIterable<Uint8Array> {
    const backend = this
    return (async function* () {
      const stream = await backend.openDownload(key)
      yield* stream
    })()
  }

  private async openDownload(key: string): Promise<AsyncIterable<Uint8Array>> {
    const fileId = await this.findFileId(key)
    if (!fileId) {
      throw new StorageLocationUnavailableException('The file is no longer at its location.')
    }
    const url = `${DRIVE_API_BASE}/files/${encodeURIComponent(fileId)}?alt=media`
    const body = await this.callToken(async (token) => {
      const response = await this.request(url, { method: 'GET' }, token)
      if (response.status === 404) {
        throw new StorageLocationUnavailableException('The file is no longer at its location.')
      }
      const value = response.status === 200 ? bodyToAsyncIterable(response.body) : null
      return { response, value }
    })
    if (!body) {
      throw new StorageLocationUnavailableException('The download could not start.')
    }
    return body
  }

  async delete(key: string): Promise<void> {
    const fileId = await this.findFileId(key)
    this.fileIdByKey.delete(key)
    if (!fileId) {
      return
    }
    const status = await this.callToken(async (token) => {
      const deleted = await this.request(
        `${DRIVE_API_BASE}/files/${encodeURIComponent(fileId)}`,
        { method: 'DELETE' },
        token
      )
      return { response: deleted, value: deleted.status }
    })
    if (status === 401) {
      throw new StorageAuthExpiredException()
    }
    if (![200, 204, 404].includes(status)) {
      throw new StorageLocationUnavailableException(`The storage location answered ${status}.`)
    }
  }

  async exists(key: string): Promise<boolean> {
    // K050-R4: never trust the memoised id — every probe revalidates
    // against Drive with a fresh lookup.
    try {
      return (await this.findFileId(key, true)) !== null
    } catch (error) {
      if (error instanceof StorageAuthExpiredException) {
        throw error
      }
      throw new StorageLocationUnavailableException('The storage location is unreachable.')
    }
  }

  async listObjects(): Promise<StorageBackendObject[]> {
    const objects: StorageBackendObject[] = []
    let pageToken: string | null = null
    do {
      const params = new URLSearchParams({
        q: `${APP_PROPERTY_QUERY} and trashed = false`,
        fields: 'nextPageToken,files(id,name,modifiedTime)',
        pageSize: '1000',
        spaces: 'drive',
      })
      if (pageToken) {
        params.set('pageToken', pageToken)
      }
      const page = await this.callToken(async (token) => {
        const response = await this.request(
          `${DRIVE_API_BASE}/files?${params.toString()}`,
          { method: 'GET' },
          token
        )
        this.assertOk(response, [200])
        const data = (await response.json()) as {
          files?: DriveFileMeta[]
          nextPageToken?: string
        }
        return { response, value: data }
      })
      for (const file of page.files ?? []) {
        if (!file.name) {
          continue
        }
        objects.push({
          key: file.name,
          lastModified: file.modifiedTime ? new Date(file.modifiedTime) : null,
        })
        if (file.id && file.name) {
          this.fileIdByKey.set(file.name, file.id)
        }
      }
      pageToken = page.nextPageToken ?? null
    } while (pageToken)
    return objects
  }

  async quota(): Promise<StorageQuota> {
    const url = `${DRIVE_API_BASE}/about?fields=${encodeURIComponent('storageQuota')}`
    return this.callToken(async (token) => {
      const response = await this.request(url, { method: 'GET' }, token)
      this.assertOk(response, [200])
      const data = (await response.json()) as {
        storageQuota?: { limit?: string; usage?: string }
      }
      const parse = (value: string | undefined): number | null => {
        if (value === undefined) {
          return null
        }
        const parsed = Number(value)
        return Number.isFinite(parsed) ? parsed : null
      }
      return {
        response,
        value: {
          limitBytes: parse(data.storageQuota?.limit),
          usageBytes: parse(data.storageQuota?.usage),
        },
      }
    })
  }
}

type DriveFetchInitLike = {
  method?: string
  headers?: Record<string, string>
  body?: unknown
}

/**
 * The container-bound factory (ARC-21): providers bind the contract
 * to this implementation; services never import it directly.
 */
export class GoogleDriveBackendFactoryImpl extends GoogleDriveBackendFactory {
  create(options: {
    tokenSource: StorageTokenSource
    fetchFn?: DriveFetch
  }): StorageBackendWithQuota {
    return new GoogleDriveBackend(options.tokenSource, options.fetchFn)
  }
}
