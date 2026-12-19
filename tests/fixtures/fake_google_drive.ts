import type { DriveFetch, DriveFetchInit, DriveFetchResponse } from '#contracts/storage_backend'

interface FakeFile {
  id: string
  name: string
  bytes: Uint8Array
  appProperties: Record<string, string>
  trashed: boolean
  modifiedTime: string
}

interface FakeSession {
  name: string
  appProperties: Record<string, string>
  bytes: Uint8Array
  total: number | null
}

const DOCUMENTED_APP_PROPERTY_CLAUSE = "appProperties has { key='agentoVault' and value='1' }"

function response(
  status: number,
  jsonBody?: unknown,
  headers: Record<string, string> = {},
  rawBody?: Uint8Array
): DriveFetchResponse {
  const headerMap = new Map(
    Object.entries(headers).map(([name, value]) => [name.toLowerCase(), value])
  )
  return {
    status,
    headers: {
      get: (name: string) => headerMap.get(name.toLowerCase()) ?? null,
    },
    body: rawBody ?? null,
    json: async () => jsonBody,
    text: async () => (jsonBody === undefined ? '' : JSON.stringify(jsonBody)),
  }
}

function concat(parts: Uint8Array[]): Uint8Array {
  const total = parts.reduce((sum, part) => sum + part.length, 0)
  const out = new Uint8Array(total)
  let offset = 0
  for (const part of parts) {
    out.set(part, offset)
    offset += part.length
  }
  return out
}

/**
 * An in-memory fake of the Google Drive v3 surface the adapter uses
 * (K050): resumable upload sessions, name+appProperties lookup,
 * alt=media download, delete, about/quota, and the OAuth token
 * endpoint. No network — tests inject `fetch` into the adapter or
 * the resolver's test seam. Tokens must be in `validTokens`; the
 * token endpoint issues `issuedAccessToken` for `validRefreshToken`
 * and accepts it from then on.
 */
export class FakeGoogleDrive {
  files = new Map<string, FakeFile>()
  sessions = new Map<string, FakeSession>()
  validTokens = new Set<string>(['good-token'])
  validRefreshToken = 'good-refresh'
  issuedAccessToken = 'new-token'
  expectedClientId = 'test-google-client-id'
  expectedClientSecret = 'test-google-client-secret'
  /** Fail every files.list with a 500 (K050-R5 probe). */
  failListWith500 = false
  quotaLimit: string | null = '1000000000'
  quotaUsage = '1000'
  /** Fail the Nth chunk PUT (1-based across all uploads) with a 500. */
  failOnPutNumber: number | null = null
  /** Accept only this many bytes of the first PUT, then 308 (K050-R2 resend probe). */
  partialAckOnFirstPut: number | null = null
  putCount = 0
  successfulPuts: string[] = []
  putRanges: string[] = []
  tokenCalls = 0
  private fileSeq = 0
  private sessionSeq = 0

  removeByName(name: string): void {
    for (const [id, file] of this.files) {
      if (file.name === name) {
        this.files.delete(id)
      }
    }
  }

  storedBytes(name: string): Uint8Array | null {
    for (const file of this.files.values()) {
      if (file.name === name) {
        return file.bytes
      }
    }
    return null
  }

  fetch: DriveFetch = async (url, init) => this.handle(url, init ?? {})

  private authorized(init: DriveFetchInit): boolean {
    const header = init.headers?.authorization ?? init.headers?.Authorization ?? ''
    return header.startsWith('Bearer ') && this.validTokens.has(header.slice(7))
  }

  private async handle(url: string, init: DriveFetchInit): Promise<DriveFetchResponse> {
    const method = init.method ?? 'GET'
    const parsed = new URL(url)

    if (parsed.hostname === 'oauth2.googleapis.com' && parsed.pathname === '/token') {
      this.tokenCalls++
      const params = new URLSearchParams(String(init.body ?? ''))
      // K050-R3: the OAuth client credentials are validated like
      // Google's — a mismatched secret (e.g. a String(secret) bug)
      // is rejected, so the suite proves release() reaches the wire.
      if (
        params.get('client_id') !== this.expectedClientId ||
        params.get('client_secret') !== this.expectedClientSecret
      ) {
        return response(401, { error: 'invalid_client' })
      }
      if (
        params.get('grant_type') === 'refresh_token' &&
        params.get('refresh_token') === this.validRefreshToken
      ) {
        this.validTokens.add(this.issuedAccessToken)
        return response(200, { access_token: this.issuedAccessToken })
      }
      return response(401, { error: 'invalid_grant' })
    }

    if (!this.authorized(init)) {
      return response(401, { error: 'unauthenticated' })
    }

    if (parsed.pathname === '/upload/drive/v3/files' && method === 'POST') {
      const meta = JSON.parse(String(init.body ?? '{}')) as {
        name?: string
        appProperties?: Record<string, string>
      }
      const declaredTotal = init.headers?.['x-upload-content-length']
      const sessionId = `session-${++this.sessionSeq}`
      this.sessions.set(sessionId, {
        name: meta.name ?? '',
        appProperties: meta.appProperties ?? {},
        bytes: new Uint8Array(0),
        total: declaredTotal === undefined ? null : Number(declaredTotal),
      })
      return response(200, {}, { location: `https://upload.test/${sessionId}` })
    }

    if (parsed.hostname === 'upload.test' && method === 'PUT') {
      const sessionId = parsed.pathname.slice(1)
      const session = this.sessions.get(sessionId)
      if (!session) {
        return response(404, {})
      }
      this.putCount++
      if (this.failOnPutNumber !== null && this.putCount === this.failOnPutNumber) {
        return response(500, { error: 'boom' })
      }
      const range = init.headers?.['content-range'] ?? ''
      this.putRanges.push(range)
      const body = init.body as Uint8Array
      // K050-R2: validate the resumable range against the declared
      // total, require contiguous appends, 308 until the final byte,
      // and finalize the file ONLY on the completing chunk.
      const finalize = (): DriveFetchResponse => {
        this.successfulPuts.push(session.name)
        const existing = [...this.files.values()].find((file) => file.name === session.name)
        if (existing) {
          existing.bytes = session.bytes
          existing.modifiedTime = new Date().toISOString()
        } else {
          const id = `drive-${++this.fileSeq}`
          this.files.set(id, {
            id,
            name: session.name,
            bytes: session.bytes,
            appProperties: session.appProperties,
            trashed: false,
            modifiedTime: new Date().toISOString(),
          })
        }
        return response(200, { name: session.name })
      }
      if (range === 'bytes */0') {
        if (session.total !== 0 || body.length !== 0) {
          return response(400, { error: 'invalid_range' })
        }
        return finalize()
      }
      const match = range.match(/^bytes (\d+)-(\d+)\/(\d+)$/)
      if (!match || session.total === null) {
        return response(400, { error: 'invalid_range' })
      }
      const start = Number(match[1])
      const end = Number(match[2])
      const total = Number(match[3])
      if (total !== session.total || end - start + 1 !== body.length || end >= total) {
        return response(400, { error: 'invalid_range' })
      }
      if (start !== session.bytes.length) {
        return response(416, {}, { range: `bytes=0-${Math.max(0, session.bytes.length - 1)}` })
      }
      if (this.partialAckOnFirstPut !== null && this.putCount === 1 && end < total - 1) {
        const accepted = Math.max(0, this.partialAckOnFirstPut - start)
        session.bytes = concat([session.bytes, body.subarray(0, accepted)])
        this.partialAckOnFirstPut = null
        return response(308, {}, { range: `bytes=0-${session.bytes.length - 1}` })
      }
      session.bytes = concat([session.bytes, body])
      if (end === total - 1) {
        return finalize()
      }
      return response(308, {}, { range: `bytes=0-${end}` })
    }

    const filesMatch = parsed.pathname.match(/^\/drive\/v3\/files(?:\/(.+))?$/)
    if (filesMatch) {
      const fileId = filesMatch[1] ? decodeURIComponent(filesMatch[1]) : null

      if (!fileId && method === 'GET') {
        if (this.failListWith500) {
          return response(500, { error: 'boom' })
        }
        const query = parsed.searchParams.get('q') ?? ''
        // K050-R1: only the documented appProperties has-clause is
        // accepted — any other query shape is a 400, so the suite
        // proves the adapter sends the documented form.
        if (query && !query.includes(DOCUMENTED_APP_PROPERTY_CLAUSE)) {
          return response(400, { error: 'invalidQuery' })
        }
        const nameMatch = query.match(/name = '((?:\\.|[^'])*)'/)
        const wanted = nameMatch ? nameMatch[1].replaceAll("\\'", "'") : null
        const scoped = [...this.files.values()].filter(
          (file) =>
            !file.trashed &&
            file.appProperties.agentoVault === '1' &&
            (wanted === null || file.name === wanted)
        )
        return response(200, {
          files: scoped.map((file) => ({
            id: file.id,
            name: file.name,
            modifiedTime: file.modifiedTime,
          })),
        })
      }

      const file = fileId ? this.files.get(fileId) : undefined
      if (!file || file.trashed) {
        return response(404, {})
      }
      if (method === 'DELETE') {
        this.files.delete(file.id)
        return response(204)
      }
      if (method === 'GET' && parsed.searchParams.get('alt') === 'media') {
        return response(200, undefined, {}, file.bytes)
      }
      return response(200, {
        id: file.id,
        name: file.name,
        size: String(file.bytes.length),
        trashed: file.trashed,
      })
    }

    if (parsed.pathname === '/drive/v3/about' && method === 'GET') {
      return response(200, {
        storageQuota: {
          ...(this.quotaLimit !== null ? { limit: this.quotaLimit } : {}),
          usage: this.quotaUsage,
        },
      })
    }

    return response(404, { error: 'not_found' })
  }
}
