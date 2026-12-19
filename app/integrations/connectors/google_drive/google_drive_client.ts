import {
  DriveClient,
  DriveClientError,
  type DriveClientAuth,
  type DriveFileSummary,
  type DrivePermissionInfo,
} from '#contracts/drive_client'

/**
 * Google Drive v3 client (K065, CN-01): per-connection auth is the
 * K062-resolved access token handed in by the caller; token
 * refresh/rotation stays in `ConnectionService` (401s surface to
 * the tool layer, which force-refreshes once through K062). All
 * reads return trimmed shapes (CN-07) — file content is downloaded
 * only for text-like mime types, bounded during the read, and
 * excerpted before it leaves this module.
 *
 * Protocol (documented Drive v3 behavior, K050 findings):
 * - Search: `files.list` with a `q` grammar of
 *   `name contains '…'`, `mimeType = '…'`, `trashed = false`,
 *   `'folderId' in parents` clauses joined by `and`; string values
 *   escape `\` and `'`.
 * - Create/update content: resumable upload — POST the metadata
 *   JSON to `/upload/drive/v3/files?uploadType=resumable` (with
 *   `X-Upload-Content-Type/Length`), then PUT the bytes to the
 *   returned `Location` session URI with a `Content-Range` header;
 *   only the final answer (200/201) completes the file. Tool-layer
 *   content is bounded (50k chars), so a single final chunk is the
 *   whole resumable session.
 * - Download: `GET /files/{id}?alt=media`, read at most
 *   MAX_DOWNLOAD_BYTES and abort the stream past that.
 * - Trash: `PATCH /files/{id}` with `{trashed: true}`.
 * - Share: `POST /files/{id}/permissions`.
 *
 * The fetch surface is injectable so unit tests stub the transport
 * with a protocol-enforcing fake and no network (K050/K063-R3
 * precedent). This connector never re-encrypts or persists user
 * files (K050 vault adapter is a separate concern) — bytes pass
 * through and are dropped.
 *
 * K065-R9 SDK deviation: this client deliberately does NOT use the
 * `googleapis` SDK for uploads. Installed googleapis (191) issues
 * `files.create` with media as a multipart/related request only —
 * it cannot run the resumable-session protocol (session POST →
 * Location → chunked PUTs answering 308 until a final 200/201)
 * that K050 proved against the documented Drive v3 behavior. The
 * hand-rolled transport here follows that protocol exactly; the
 * session `Location` is validated (https + upload origin) before
 * any token-bearing PUT is sent to it (K065-R3).
 */
const DRIVE_API_BASE = 'https://www.googleapis.com/drive/v3'
const UPLOAD_BASE = 'https://www.googleapis.com/upload/drive/v3'
const FILE_FIELDS = 'id,name,mimeType,size,parents,modifiedTime,trashed,webViewLink'
const PERMISSION_FIELDS = 'id,type,role,emailAddress,displayName'

/** Hard download ceiling (CN-07): past this the stream is aborted. */
const MAX_DOWNLOAD_BYTES = 1024 * 1024
/** Bounded excerpt returned to the model (CN-07, K063 cap precedent). */
const TEXT_EXCERPT_CHARS = 3000
/** Create/update nothing larger than this through the tool surface. */
const MAX_UPLOAD_BYTES = 5 * 1024 * 1024

export interface DriveFetchInitLike {
  method?: string
  headers?: Record<string, string>
  body?: string | Uint8Array
}

export interface DriveFetchResponseLike {
  status: number
  headers: { get(name: string): string | null }
  json(): Promise<unknown>
  text(): Promise<string>
  body?: unknown
  arrayBuffer(): Promise<ArrayBuffer>
}

export type DriveFetchLike = (
  url: string,
  init?: DriveFetchInitLike
) => Promise<DriveFetchResponseLike>

interface DriveFileResource {
  id?: string | null
  name?: string | null
  mimeType?: string | null
  size?: string | number | null
  parents?: string[] | null
  modifiedTime?: string | null
  trashed?: boolean | null
  webViewLink?: string | null
}

interface DrivePermissionResource {
  id?: string | null
  type?: string | null
  role?: string | null
  emailAddress?: string | null
  displayName?: string | null
}

function escapeQueryValue(value: string): string {
  return value.replaceAll('\\', '\\\\').replaceAll("'", "\\'")
}

function summaryOf(file: DriveFileResource): DriveFileSummary {
  const size =
    typeof file.size === 'string'
      ? Number.parseInt(file.size, 10)
      : typeof file.size === 'number'
        ? file.size
        : null
  return {
    id: file.id ?? '',
    name: file.name ?? '',
    mimeType: file.mimeType ?? '',
    size: Number.isFinite(size) ? (size as number) : null,
    parents: file.parents ?? [],
    modifiedTime: file.modifiedTime ?? null,
    trashed: file.trashed === true,
    webViewLink: file.webViewLink ?? null,
  }
}

function permissionOf(permission: DrivePermissionResource): DrivePermissionInfo {
  return {
    id: permission.id ?? '',
    type: permission.type ?? '',
    role: permission.role ?? '',
    emailAddress: permission.emailAddress ?? null,
    displayName: permission.displayName ?? null,
  }
}

/** Text-like mime types whose content may be excerpted (CN-07). */
function isTextLike(mimeType: string): boolean {
  if (mimeType.startsWith('text/')) {
    return true
  }
  if (
    mimeType === 'application/json' ||
    mimeType === 'application/xml' ||
    mimeType === 'application/javascript' ||
    mimeType === 'application/x-javascript'
  ) {
    return true
  }
  return mimeType.endsWith('+json') || mimeType.endsWith('+xml')
}

async function errorReason(response: DriveFetchResponseLike): Promise<string | null> {
  try {
    const body = (await response.json()) as {
      error?: { errors?: Array<{ reason?: string }> }
    }
    return body.error?.errors?.[0]?.reason ?? null
  } catch {
    return null
  }
}

function defaultFetch(url: string, init?: DriveFetchInitLike): Promise<DriveFetchResponseLike> {
  // Boundary cast: our minimal init shape forwards to the platform
  // fetch unchanged (Uint8Array bodies are copied to ArrayBuffer-
  // backed views so DOM lib types accept them).
  const requestInit: RequestInit | undefined = init
    ? {
        method: init.method,
        headers: init.headers,
        body: init.body instanceof Uint8Array ? new Uint8Array(init.body) : init.body,
      }
    : undefined
  return fetch(url, requestInit) as Promise<DriveFetchResponseLike>
}

/**
 * The Drive v3 client behind {@link DriveClient} (K065). The fetch
 * function is injectable for tests; production uses global fetch
 * with the per-connection access token from K062.
 */
export default class GoogleDriveClient extends DriveClient {
  constructor(
    private fetchFn: DriveFetchLike = defaultFetch,
    private apiBase: string = DRIVE_API_BASE,
    private uploadBase: string = UPLOAD_BASE
  ) {
    super()
  }

  private async request(
    auth: DriveClientAuth,
    url: string,
    init: DriveFetchInitLike = {},
    okStatuses: number[] = [200]
  ): Promise<DriveFetchResponseLike> {
    const response = await this.fetchFn(url, {
      ...init,
      headers: {
        authorization: `Bearer ${auth.accessToken}`,
        accept: 'application/json',
        ...(init.headers ?? {}),
      },
    })
    if (!okStatuses.includes(response.status)) {
      throw new DriveClientError(response.status, await errorReason(response))
    }
    return response
  }

  private async requestJson<T>(
    auth: DriveClientAuth,
    url: string,
    init: DriveFetchInitLike = {},
    okStatuses: number[] = [200]
  ): Promise<T> {
    const response = await this.request(auth, url, init, okStatuses)
    return (await response.json()) as T
  }

  async listFiles(input: {
    auth: DriveClientAuth
    nameContains?: string | null
    mimeType?: string | null
    parentFolderId?: string | null
    maxResults: number
  }): Promise<DriveFileSummary[]> {
    const clauses = ['trashed = false']
    if (input.nameContains) {
      clauses.push(`name contains '${escapeQueryValue(input.nameContains)}'`)
    }
    if (input.mimeType) {
      clauses.push(`mimeType = '${escapeQueryValue(input.mimeType)}'`)
    }
    if (input.parentFolderId) {
      clauses.push(`'${escapeQueryValue(input.parentFolderId)}' in parents`)
    }
    const pageSize = Math.min(100, Math.max(1, Math.floor(input.maxResults) || 1))
    const params = new URLSearchParams({
      q: clauses.join(' and '),
      fields: `files(${FILE_FIELDS})`,
      pageSize: String(pageSize),
      spaces: 'drive',
    })
    const data = await this.requestJson<{ files?: DriveFileResource[] }>(
      input.auth,
      `${this.apiBase}/files?${params.toString()}`
    )
    return (data.files ?? []).map(summaryOf)
  }

  async getFile(input: { auth: DriveClientAuth; id: string }): Promise<DriveFileSummary> {
    const params = new URLSearchParams({ fields: FILE_FIELDS })
    const data = await this.requestJson<DriveFileResource>(
      input.auth,
      `${this.apiBase}/files/${encodeURIComponent(input.id)}?${params.toString()}`
    )
    return summaryOf(data)
  }

  async readTextExcerpt(input: {
    auth: DriveClientAuth
    id: string
  }): Promise<{ text: string | null; truncated: boolean }> {
    const file = await this.getFile(input)
    if (!isTextLike(file.mimeType)) {
      return { text: null, truncated: false }
    }
    const response = await this.request(
      input.auth,
      `${this.apiBase}/files/${encodeURIComponent(input.id)}?alt=media`
    )
    const bytes = await readBounded(response, MAX_DOWNLOAD_BYTES)
    const decoded = new TextDecoder().decode(bytes.bytes)
    return {
      text: decoded.slice(0, TEXT_EXCERPT_CHARS) || null,
      truncated: bytes.truncated || decoded.length > TEXT_EXCERPT_CHARS,
    }
  }

  async createFile(input: {
    auth: DriveClientAuth
    name: string
    mimeType: string
    content: string
    parentFolderId?: string | null
  }): Promise<DriveFileSummary> {
    const metadata: Record<string, unknown> = { name: input.name, mimeType: input.mimeType }
    if (input.parentFolderId) {
      metadata.parents = [input.parentFolderId]
    }
    const created = await this.upload(input.auth, null, metadata, input.content, input.mimeType)
    return summaryOf(created)
  }

  async updateFileContent(input: {
    auth: DriveClientAuth
    id: string
    content: string
    mimeType?: string | null
  }): Promise<DriveFileSummary> {
    const metadata: Record<string, unknown> = {}
    if (input.mimeType) {
      metadata.mimeType = input.mimeType
    }
    // K065-R6: without an explicit mime type, preserve the file's
    // existing one in the upload headers instead of degrading the
    // content type to application/octet-stream.
    let mimeType = input.mimeType ?? null
    if (!mimeType) {
      const existing = await this.getFile({ auth: input.auth, id: input.id })
      mimeType = existing.mimeType || null
    }
    const updated = await this.upload(input.auth, input.id, metadata, input.content, mimeType)
    return summaryOf(updated)
  }

  /**
   * Resumable-upload session (K050 protocol): initiate with the
   * JSON metadata, then PUT the full content in one final chunk
   * with an exact Content-Range. Only a 200/201 on that final PUT
   * completes the file.
   *
   * K065-R6 single-chunk deviation: the tool surface caps content
   * at 50k chars and this client rejects anything over
   * MAX_UPLOAD_BYTES before any session POST, so the whole body
   * already lives in memory and one final PUT is the entire
   * resumable session — no spooling or chunk slicing needed. A
   * 308 answer (session unexpectedly incomplete) surfaces as the
   * typed retryable DRIVE_RESUMABLE_INCOMPLETE error, never a
   * silent success.
   */
  private async upload(
    auth: DriveClientAuth,
    fileId: string | null,
    metadata: Record<string, unknown>,
    content: string,
    mimeType: string | null | undefined
  ): Promise<DriveFileResource> {
    const bytes = new TextEncoder().encode(content)
    if (bytes.length > MAX_UPLOAD_BYTES) {
      throw new DriveClientError(413, 'uploadTooLarge')
    }
    const target = fileId
      ? `${this.uploadBase}/files/${encodeURIComponent(fileId)}?uploadType=resumable`
      : `${this.uploadBase}/files?uploadType=resumable`

    const session = await this.request(auth, target, {
      method: 'POST',
      headers: {
        'content-type': 'application/json; charset=UTF-8',
        'x-upload-content-type': mimeType ?? 'application/octet-stream',
        'x-upload-content-length': String(bytes.length),
      },
      body: JSON.stringify(metadata),
    })
    const location = session.headers.get('location')
    if (!location) {
      throw new DriveClientError(session.status, 'missingUploadSession')
    }
    // K065-R3: never send the access token to a foreign session
    // URL — the Location must be https on the configured upload
    // origin, or the session is refused before any PUT.
    const sessionUrl = validatedSessionUrl(location, this.uploadBase)
    const range = bytes.length === 0 ? 'bytes */0' : `bytes 0-${bytes.length - 1}/${bytes.length}`
    const done = await this.request(
      auth,
      sessionUrl,
      {
        method: 'PUT',
        headers: {
          'content-type': mimeType ?? 'application/octet-stream',
          'content-length': String(bytes.length),
          'content-range': range,
        },
        body: bytes,
      },
      [200, 201]
    )
    return (await done.json()) as DriveFileResource
  }

  async trashFile(input: { auth: DriveClientAuth; id: string }): Promise<{ id: string }> {
    const params = new URLSearchParams({ fields: 'id,trashed' })
    const data = await this.requestJson<DriveFileResource>(
      input.auth,
      `${this.apiBase}/files/${encodeURIComponent(input.id)}?${params.toString()}`,
      {
        method: 'PATCH',
        headers: { 'content-type': 'application/json; charset=UTF-8' },
        body: JSON.stringify({ trashed: true }),
      }
    )
    return { id: data.id ?? input.id }
  }

  async listPermissions(input: {
    auth: DriveClientAuth
    fileId: string
  }): Promise<DrivePermissionInfo[]> {
    const params = new URLSearchParams({ fields: `permissions(${PERMISSION_FIELDS})` })
    const data = await this.requestJson<{ permissions?: DrivePermissionResource[] }>(
      input.auth,
      `${this.apiBase}/files/${encodeURIComponent(input.fileId)}/permissions?${params.toString()}`
    )
    return (data.permissions ?? []).map(permissionOf)
  }

  async createPermission(input: {
    auth: DriveClientAuth
    fileId: string
    role: string
    type: string
    emailAddress?: string | null
  }): Promise<DrivePermissionInfo> {
    const body: Record<string, unknown> = { type: input.type, role: input.role }
    if (input.emailAddress) {
      body.emailAddress = input.emailAddress
    }
    const params = new URLSearchParams({ fields: PERMISSION_FIELDS })
    const data = await this.requestJson<DrivePermissionResource>(
      input.auth,
      `${this.apiBase}/files/${encodeURIComponent(input.fileId)}/permissions?${params.toString()}`,
      {
        method: 'POST',
        headers: { 'content-type': 'application/json; charset=UTF-8' },
        body: JSON.stringify(body),
      },
      [200, 201]
    )
    return permissionOf(data)
  }
}

/**
 * K065-R3: validates a resumable session Location before the
 * token-bearing PUT — must parse, be https, and share the
 * configured upload origin. Anything else is a typed refusal and
 * no request is sent to the foreign URL.
 */
function validatedSessionUrl(location: string, uploadBase: string): string {
  let parsed: URL
  let expected: URL
  try {
    parsed = new URL(location)
    expected = new URL(uploadBase)
  } catch {
    throw new DriveClientError(502, 'invalidUploadSession')
  }
  if (parsed.protocol !== 'https:' || parsed.origin !== expected.origin) {
    throw new DriveClientError(502, 'foreignUploadSession')
  }
  return parsed.toString()
}

/**
 * Reads at most `maxBytes` from a download response, cancelling
 * the stream past the cap (CN-07): the caller excerpts from what
 * fit, never the whole file.
 */
async function readBounded(
  response: DriveFetchResponseLike,
  maxBytes: number
): Promise<{ bytes: Uint8Array; truncated: boolean }> {
  const body = response.body as
    | {
        getReader?: () => {
          read(): Promise<{ done: boolean; value?: Uint8Array }>
          cancel(): Promise<void>
        }
      }
    | null
    | undefined
  if (body && typeof body.getReader === 'function') {
    const reader = body.getReader()
    const chunks: Uint8Array[] = []
    let total = 0
    let truncated = false
    for (;;) {
      const { done, value } = await reader.read()
      if (done) {
        break
      }
      if (!value) {
        continue
      }
      if (total + value.length > maxBytes) {
        const keep = Math.max(0, maxBytes - total)
        if (keep > 0) {
          chunks.push(value.slice(0, keep))
          // K065-R1: account the KEPT bytes so concatBytes' known
          // total matches the chunks actually buffered.
          total += keep
        }
        truncated = true
        await reader.cancel()
        break
      }
      chunks.push(value)
      total += value.length
    }
    return { bytes: concatBytes(chunks, total), truncated }
  }
  const buffer = new Uint8Array(await response.arrayBuffer())
  if (buffer.length <= maxBytes) {
    return { bytes: buffer, truncated: false }
  }
  return { bytes: buffer.slice(0, maxBytes), truncated: true }
}

function concatBytes(chunks: Uint8Array[], knownTotal?: number): Uint8Array {
  const total = knownTotal ?? chunks.reduce((sum, chunk) => sum + chunk.length, 0)
  const out = new Uint8Array(total)
  let offset = 0
  for (const chunk of chunks) {
    out.set(chunk, offset)
    offset += chunk.length
  }
  return out
}
