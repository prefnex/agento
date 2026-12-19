import { test } from '@japa/runner'
import GoogleDriveClient, {
  type DriveFetchInitLike,
} from '#integrations/connectors/google_drive/google_drive_client'
import { DriveClientError } from '#contracts/drive_client'

/**
 * K065: the real Drive v3 client exercised against a
 * protocol-enforcing fake transport (no network): documented
 * query grammar (malformed clauses rejected), resumable-upload
 * session handshake (metadata POST → Location → bounded PUT with
 * exact Content-Range), bounded download, typed quota errors.
 */

interface FakeFile {
  id: string
  name: string
  mimeType: string
  bytes: Uint8Array
  parents: string[]
  trashed: boolean
  modifiedTime: string
}

interface Session {
  metadata: Record<string, unknown>
  fileId: string | null
  total: number
  done: boolean
  contentType: string | null
}

function jsonResponse(
  status: number,
  body: unknown,
  headers: Record<string, string> = {}
): {
  status: number
  headers: { get(name: string): string | null }
  json(): Promise<unknown>
  text(): Promise<string>
  arrayBuffer(): Promise<ArrayBuffer>
  body: undefined
} {
  const headerMap = new Map(
    Object.entries(headers).map(([name, value]) => [name.toLowerCase(), value])
  )
  return {
    status,
    headers: { get: (name: string) => headerMap.get(name.toLowerCase()) ?? null },
    json: async () => body,
    text: async () => JSON.stringify(body),
    arrayBuffer: async () => new TextEncoder().encode(JSON.stringify(body)).buffer as ArrayBuffer,
    body: undefined,
  }
}

function resourceOf(file: FakeFile): Record<string, unknown> {
  return {
    id: file.id,
    name: file.name,
    mimeType: file.mimeType,
    size: String(file.bytes.length),
    parents: file.parents,
    modifiedTime: file.modifiedTime,
    trashed: file.trashed,
    webViewLink: `https://drive.example/${file.id}`,
  }
}

function unescapeQueryValue(value: string): string {
  return value.replaceAll("\\'", "'").replaceAll('\\\\', '\\')
}

/** Splits a Drive q string on top-level ` and ` (outside quotes). */
function splitClauses(query: string): string[] {
  const clauses: string[] = []
  let current = ''
  let inQuote = false
  for (let i = 0; i < query.length; i++) {
    const char = query[i]
    if (char === '\\' && inQuote) {
      current += char + (query[i + 1] ?? '')
      i++
      continue
    }
    if (char === "'") {
      inQuote = !inQuote
      current += char
      continue
    }
    if (!inQuote && query.startsWith(' and ', i)) {
      clauses.push(current)
      current = ''
      i += 4
      continue
    }
    current += char
  }
  if (current) {
    clauses.push(current)
  }
  return clauses
}

class ProtocolFakeDrive {
  files = new Map<string, FakeFile>()
  sessions = new Map<string, Session>()
  permissions = new Map<string, Array<Record<string, unknown>>>()
  calls: Array<{ method: string; url: string }> = []
  downloads = 0
  quotaNext = false
  foreignLocation = false
  incompleteNext = false
  cancelCalled = false
  private counter = 0

  seed(file: FakeFile): void {
    this.files.set(file.id, file)
  }

  fetch = async (url: string, init: DriveFetchInitLike = {}) => {
    const method = init.method ?? 'GET'
    this.calls.push({ method, url })
    const parsed = new URL(url)
    const headers = init.headers ?? {}
    if (headers.authorization !== 'Bearer token-1') {
      return jsonResponse(401, { error: { errors: [{ reason: 'unauthorized' }] } })
    }
    if (this.quotaNext) {
      this.quotaNext = false
      return jsonResponse(429, { error: { errors: [{ reason: 'rateLimitExceeded' }] } })
    }
    const path = parsed.pathname

    // Resumable upload initiation + chunk PUT.
    if (path === '/upload/drive/v3/files' && method === 'POST') {
      if (parsed.searchParams.get('uploadType') !== 'resumable') {
        return jsonResponse(400, { error: { errors: [{ reason: 'invalidUploadType' }] } })
      }
      const total = Number(headers['x-upload-content-length'] ?? -1)
      if (!Number.isInteger(total) || total < 0) {
        return jsonResponse(400, { error: { errors: [{ reason: 'missingContentLength' }] } })
      }
      const metadata = JSON.parse(String(init.body ?? '{}')) as Record<string, unknown>
      const sessionId = `session-${++this.counter}`
      this.sessions.set(sessionId, {
        metadata,
        fileId: null,
        total,
        done: false,
        contentType: headers['x-upload-content-type'] ?? null,
      })
      return jsonResponse(
        200,
        {},
        {
          location: this.foreignLocation
            ? 'https://evil.example/session'
            : `https://upload.test/${sessionId}`,
        }
      )
    }
    if (path.startsWith('/upload/drive/v3/files/') && method === 'POST') {
      if (parsed.searchParams.get('uploadType') !== 'resumable') {
        return jsonResponse(400, { error: { errors: [{ reason: 'invalidUploadType' }] } })
      }
      const fileId = decodeURIComponent(path.replace('/upload/drive/v3/files/', ''))
      if (!this.files.has(fileId)) {
        return jsonResponse(404, { error: { errors: [{ reason: 'notFound' }] } })
      }
      const total = Number(headers['x-upload-content-length'] ?? -1)
      const metadata = JSON.parse(String(init.body ?? '{}')) as Record<string, unknown>
      const sessionId = `session-${++this.counter}`
      this.sessions.set(sessionId, {
        metadata,
        fileId,
        total,
        done: false,
        contentType: headers['x-upload-content-type'] ?? null,
      })
      return jsonResponse(
        200,
        {},
        {
          location: this.foreignLocation
            ? 'https://evil.example/session'
            : `https://upload.test/${sessionId}`,
        }
      )
    }
    if (url.startsWith('https://upload.test/') && method === 'PUT') {
      if (this.incompleteNext) {
        this.incompleteNext = false
        return jsonResponse(308, {}, { range: 'bytes=0-3' })
      }
      const sessionId = url.replace('https://upload.test/', '')
      const session = this.sessions.get(sessionId)
      if (!session || session.done) {
        return jsonResponse(400, { error: { errors: [{ reason: 'invalidSession' }] } })
      }
      const range = headers['content-range'] ?? ''
      const bodyBytes =
        init.body instanceof Uint8Array
          ? init.body
          : new TextEncoder().encode(String(init.body ?? ''))
      const match = /^bytes (\d+)-(\d+)\/(\d+)$/.exec(range)
      const empty = range === 'bytes */0'
      if (!empty && !match) {
        return jsonResponse(400, { error: { errors: [{ reason: 'invalidRange' }] } })
      }
      if (!empty) {
        const [, start, end, total] = match as unknown as [string, string, string, string]
        if (
          Number(total) !== session.total ||
          Number(end) - Number(start) + 1 !== bodyBytes.length ||
          Number(end) !== session.total - 1
        ) {
          return jsonResponse(400, { error: { errors: [{ reason: 'rangeMismatch' }] } })
        }
      } else if (session.total !== 0 || bodyBytes.length !== 0) {
        return jsonResponse(400, { error: { errors: [{ reason: 'rangeMismatch' }] } })
      }
      session.done = true
      const existing = session.fileId ? this.files.get(session.fileId) : undefined
      const file: FakeFile = {
        id: existing?.id ?? `file-${++this.counter}`,
        name: String(session.metadata.name ?? existing?.name ?? 'untitled'),
        mimeType: String(
          session.metadata.mimeType ?? headers['content-type'] ?? existing?.mimeType ?? 'text/plain'
        ),
        bytes: bodyBytes,
        parents: Array.isArray(session.metadata.parents)
          ? (session.metadata.parents as string[])
          : (existing?.parents ?? []),
        trashed: existing?.trashed ?? false,
        modifiedTime: '2026-12-19T00:00:00.000Z',
      }
      this.files.set(file.id, file)
      return jsonResponse(200, resourceOf(file))
    }

    if (path === '/drive/v3/files' && method === 'GET') {
      const query = parsed.searchParams.get('q') ?? ''
      const clauses = splitClauses(query)
      let result = [...this.files.values()].filter((file) => !file.trashed)
      for (const clause of clauses) {
        const nameMatch = /^name contains '((?:\\.|[^'\\])*)'$/.exec(clause)
        const mimeMatch = /^mimeType = '((?:\\.|[^'\\])*)'$/.exec(clause)
        const parentsMatch = /^'((?:\\.|[^'\\])*)' in parents$/.exec(clause)
        if (clause === 'trashed = false') {
          continue
        } else if (nameMatch) {
          const needle = unescapeQueryValue(nameMatch[1])
          result = result.filter((file) => file.name.toLowerCase().includes(needle.toLowerCase()))
        } else if (mimeMatch) {
          const mime = unescapeQueryValue(mimeMatch[1])
          result = result.filter((file) => file.mimeType === mime)
        } else if (parentsMatch) {
          const parent = unescapeQueryValue(parentsMatch[1])
          result = result.filter((file) => file.parents.includes(parent))
        } else {
          return jsonResponse(400, { error: { errors: [{ reason: 'invalidQuery' }] } })
        }
      }
      const pageSize = Number(parsed.searchParams.get('pageSize') ?? result.length)
      return jsonResponse(200, { files: result.slice(0, pageSize).map(resourceOf) })
    }

    const fileMatch = /^\/drive\/v3\/files\/([^/]+)$/.exec(path)
    if (fileMatch && method === 'GET') {
      const file = this.files.get(decodeURIComponent(fileMatch[1]))
      if (!file) {
        return jsonResponse(404, { error: { errors: [{ reason: 'notFound' }] } })
      }
      if (parsed.searchParams.get('alt') === 'media') {
        this.downloads++
        const bytes = file.bytes
        const response = jsonResponse(200, {})
        return {
          ...response,
          arrayBuffer: async () =>
            bytes.buffer.slice(
              bytes.byteOffset,
              bytes.byteOffset + bytes.byteLength
            ) as ArrayBuffer,
          body: {
            getReader: () => {
              // Irregular chunk sizes (K065-R1): the bounded reader
              // must cap mid-stream across odd boundaries.
              const sizes = [10, 1, 65537, 3, 262144, 99991]
              const chunks: Uint8Array[] = []
              let offset = 0
              let step = 0
              while (offset < bytes.length) {
                const size = sizes[step++ % sizes.length]
                chunks.push(bytes.slice(offset, offset + size))
                offset += size
              }
              let index = 0
              return {
                read: async () => {
                  if (index >= chunks.length) {
                    return { done: true }
                  }
                  return { done: false, value: chunks[index++] }
                },
                cancel: async () => {
                  this.cancelCalled = true
                },
              }
            },
          },
        }
      }
      return jsonResponse(200, resourceOf(file))
    }
    if (fileMatch && method === 'PATCH') {
      const file = this.files.get(decodeURIComponent(fileMatch[1]))
      if (!file) {
        return jsonResponse(404, { error: { errors: [{ reason: 'notFound' }] } })
      }
      const body = JSON.parse(String(init.body ?? '{}')) as { trashed?: boolean }
      if (body.trashed === true) {
        file.trashed = true
      }
      return jsonResponse(200, resourceOf(file))
    }

    const permMatch = /^\/drive\/v3\/files\/([^/]+)\/permissions(?:\/([^/]+))?$/.exec(path)
    if (permMatch) {
      const fileId = decodeURIComponent(permMatch[1])
      if (!this.files.has(fileId)) {
        return jsonResponse(404, { error: { errors: [{ reason: 'notFound' }] } })
      }
      const list = this.permissions.get(fileId) ?? []
      if (method === 'GET') {
        return jsonResponse(200, { permissions: list })
      }
      if (method === 'POST') {
        const body = JSON.parse(String(init.body ?? '{}')) as Record<string, unknown>
        const created = {
          id: `perm-${++this.counter}`,
          type: body.type,
          role: body.role,
          emailAddress: body.emailAddress ?? null,
          displayName: null,
        }
        list.push(created)
        this.permissions.set(fileId, list)
        return jsonResponse(200, created)
      }
    }

    return jsonResponse(404, { error: { errors: [{ reason: 'unknownRoute' }] } })
  }
}

const AUTH = { accessToken: 'token-1' }

function makeClient(fake: ProtocolFakeDrive): GoogleDriveClient {
  // Upload base on the fake's origin so session Locations validate.
  return new GoogleDriveClient(
    fake.fetch,
    'https://www.googleapis.com/drive/v3',
    'https://upload.test/upload/drive/v3'
  )
}

function seedText(fake: ProtocolFakeDrive): void {
  fake.seed({
    id: 'f-text',
    name: "O'Brien notes",
    mimeType: 'text/plain',
    bytes: new TextEncoder().encode('hello drive world'),
    parents: ['folder-1'],
    trashed: false,
    modifiedTime: '2026-12-19T00:00:00.000Z',
  })
  fake.seed({
    id: 'f-bin',
    name: 'photo.png',
    mimeType: 'image/png',
    bytes: new Uint8Array([137, 80, 78, 71]),
    parents: ['folder-1'],
    trashed: false,
    modifiedTime: '2026-12-19T00:00:00.000Z',
  })
}

test.group('GoogleDriveClient (K065)', () => {
  test('list: documented q grammar (escaped quote, mime, parents, trashed)', async ({ assert }) => {
    const fake = new ProtocolFakeDrive()
    seedText(fake)
    const client = makeClient(fake)
    const byName = await client.listFiles({ auth: AUTH, nameContains: "O'Brien", maxResults: 10 })
    assert.lengthOf(byName, 1)
    assert.equal(byName[0].name, "O'Brien notes")
    assert.equal(byName[0].size, 17)

    const byParent = await client.listFiles({
      auth: AUTH,
      parentFolderId: 'folder-1',
      mimeType: 'image/png',
      maxResults: 10,
    })
    assert.deepEqual(
      byParent.map((file) => file.id),
      ['f-bin']
    )
  })

  test('create: resumable session handshake then a single final PUT', async ({ assert }) => {
    const fake = new ProtocolFakeDrive()
    const client = makeClient(fake)
    const created = await client.createFile({
      auth: AUTH,
      name: 'new.txt',
      mimeType: 'text/plain',
      content: 'fresh content',
      parentFolderId: 'folder-9',
    })
    assert.equal(created.name, 'new.txt')
    assert.deepEqual(created.parents, ['folder-9'])
    assert.equal(created.size, 13)
    const session = [...fake.sessions.values()][0]
    assert.isTrue(session.done)
    assert.equal(session.metadata.name, 'new.txt')
  })

  test('update: resumable session bound to the existing file', async ({ assert }) => {
    const fake = new ProtocolFakeDrive()
    seedText(fake)
    const client = makeClient(fake)
    const updated = await client.updateFileContent({
      auth: AUTH,
      id: 'f-text',
      content: 'replaced',
    })
    assert.equal(updated.id, 'f-text')
    assert.equal(updated.size, 8)
    assert.equal(new TextDecoder().decode(fake.files.get('f-text')?.bytes), 'replaced')
  })

  test('readTextExcerpt: text decodes bounded; binary never downloads', async ({ assert }) => {
    const fake = new ProtocolFakeDrive()
    seedText(fake)
    fake.seed({
      id: 'f-big',
      name: 'big.txt',
      mimeType: 'text/plain',
      bytes: new TextEncoder().encode('x'.repeat(5000)),
      parents: [],
      trashed: false,
      modifiedTime: '2026-12-19T00:00:00.000Z',
    })
    const client = makeClient(fake)
    const text = await client.readTextExcerpt({ auth: AUTH, id: 'f-text' })
    assert.equal(text.text, 'hello drive world')
    assert.isFalse(text.truncated)

    const before = fake.downloads
    const binary = await client.readTextExcerpt({ auth: AUTH, id: 'f-bin' })
    assert.isNull(binary.text)
    assert.equal(fake.downloads, before, 'binary files are metadata-only (CN-07)')

    const big = await client.readTextExcerpt({ auth: AUTH, id: 'f-big' })
    assert.equal(big.text?.length, 3000)
    assert.isTrue(big.truncated)
  })

  test('trash + permissions: PATCH trashed, share create/list', async ({ assert }) => {
    const fake = new ProtocolFakeDrive()
    seedText(fake)
    const client = makeClient(fake)
    const trashed = await client.trashFile({ auth: AUTH, id: 'f-bin' })
    assert.equal(trashed.id, 'f-bin')
    assert.isTrue(fake.files.get('f-bin')?.trashed)

    const created = await client.createPermission({
      auth: AUTH,
      fileId: 'f-text',
      role: 'reader',
      type: 'user',
      emailAddress: 'bob@example.com',
    })
    assert.equal(created.emailAddress, 'bob@example.com')
    const listed = await client.listPermissions({ auth: AUTH, fileId: 'f-text' })
    assert.lengthOf(listed, 1)
  })

  test('R1: download crossing the 1MiB cap in odd chunks truncates without throwing and cancels', async ({
    assert,
  }) => {
    const fake = new ProtocolFakeDrive()
    fake.seed({
      id: 'f-huge',
      name: 'huge.txt',
      mimeType: 'text/plain',
      bytes: new TextEncoder().encode('y'.repeat(1500 * 1024)),
      parents: [],
      trashed: false,
      modifiedTime: '2026-12-19T00:00:00.000Z',
    })
    const client = makeClient(fake)
    const excerpt = await client.readTextExcerpt({ auth: AUTH, id: 'f-huge' })
    assert.isTrue(excerpt.truncated)
    assert.equal(excerpt.text?.length, 3000)
    assert.isTrue(fake.cancelCalled, 'reader cancelled at the cap')
  })

  test('R3: foreign session Location is refused typed and no PUT is sent', async ({ assert }) => {
    const fake = new ProtocolFakeDrive()
    fake.foreignLocation = true
    const client = makeClient(fake)
    let caught: unknown = null
    try {
      await client.createFile({
        auth: AUTH,
        name: 'new.txt',
        mimeType: 'text/plain',
        content: 'fresh content',
      })
    } catch (error) {
      caught = error
    }
    assert.instanceOf(caught, DriveClientError)
    assert.equal((caught as DriveClientError).reason, 'foreignUploadSession')
    assert.lengthOf(
      fake.calls.filter((call) => call.method === 'PUT'),
      0,
      'token never sent to a foreign origin'
    )
  })

  test('R6: a 308 on the final PUT surfaces typed DRIVE_RESUMABLE_INCOMPLETE (retryable)', async ({
    assert,
  }) => {
    const fake = new ProtocolFakeDrive()
    fake.incompleteNext = true
    const client = makeClient(fake)
    let caught: unknown = null
    try {
      await client.createFile({
        auth: AUTH,
        name: 'new.txt',
        mimeType: 'text/plain',
        content: 'fresh content',
      })
    } catch (error) {
      caught = error
    }
    assert.instanceOf(caught, DriveClientError)
    assert.equal((caught as DriveClientError).code, 'DRIVE_RESUMABLE_INCOMPLETE')
    assert.isTrue((caught as DriveClientError).retryable)
  })

  test('R6: update without mimeType preserves the existing file mime in upload headers', async ({
    assert,
  }) => {
    const fake = new ProtocolFakeDrive()
    seedText(fake)
    const client = makeClient(fake)
    await client.updateFileContent({ auth: AUTH, id: 'f-text', content: 'replaced' })
    const session = [...fake.sessions.values()][0]
    assert.equal(session.contentType, 'text/plain', 'not application/octet-stream')
  })

  test('R8: >5MiB upload is rejected before any session POST', async ({ assert }) => {
    const fake = new ProtocolFakeDrive()
    const client = makeClient(fake)
    let caught: unknown = null
    try {
      await client.createFile({
        auth: AUTH,
        name: 'huge.txt',
        mimeType: 'text/plain',
        content: 'x'.repeat(5 * 1024 * 1024 + 1),
      })
    } catch (error) {
      caught = error
    }
    assert.instanceOf(caught, DriveClientError)
    assert.equal((caught as DriveClientError).status, 413)
    assert.lengthOf(fake.sessions, 0, 'no session initiated')
    assert.lengthOf(
      fake.calls.filter((call) => call.method === 'POST'),
      0,
      'rejected before any session request'
    )
  })

  test('errors: quota typed, 401 surfaces, wrong token refused by protocol', async ({ assert }) => {
    const fake = new ProtocolFakeDrive()
    seedText(fake)
    const client = makeClient(fake)
    fake.quotaNext = true
    let quota: unknown = null
    try {
      await client.listFiles({ auth: AUTH, maxResults: 1 })
    } catch (error) {
      quota = error
    }
    assert.instanceOf(quota, DriveClientError)
    assert.equal((quota as DriveClientError).code, 'DRIVE_QUOTA_EXCEEDED')
    assert.equal((quota as DriveClientError).status, 429)

    let unauthorized: unknown = null
    try {
      await client.listFiles({ auth: { accessToken: 'wrong' }, maxResults: 1 })
    } catch (error) {
      unauthorized = error
    }
    assert.instanceOf(unauthorized, DriveClientError)
    assert.equal((unauthorized as DriveClientError).status, 401)
  })
})
