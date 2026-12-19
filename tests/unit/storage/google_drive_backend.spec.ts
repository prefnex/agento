import { test } from '@japa/runner'
import type { StorageTokenSource } from '#contracts/storage_backend'
import { GoogleDriveBackend } from '#integrations/storage/google_drive_backend'
import StorageAuthExpiredException from '#exceptions/vault/storage_auth_expired_exception'
import StorageLocationUnavailableException from '#exceptions/vault/storage_location_unavailable_exception'
import { FakeGoogleDrive } from '../../fixtures/fake_google_drive.js'

function tokenSource(overrides: Partial<StorageTokenSource> = {}): StorageTokenSource {
  return {
    accessToken: async () => 'good-token',
    refreshAccessToken: async () => 'good-token',
    ...overrides,
  }
}

async function* chunksOf(data: Uint8Array, size = 4096) {
  for (let offset = 0; offset < data.length; offset += size) {
    yield data.subarray(offset, offset + size)
  }
}

async function collect(stream: AsyncIterable<Uint8Array>): Promise<Buffer> {
  const parts: Uint8Array[] = []
  for await (const chunk of stream) {
    parts.push(chunk)
  }
  return Buffer.concat(parts)
}

test.group('GoogleDriveBackend adapter (K050)', () => {
  test('round-trips opaque ciphertext bytes under the storage key with appProperties scoping', async ({
    assert,
  }) => {
    const drive = new FakeGoogleDrive()
    const backend = new GoogleDriveBackend(tokenSource(), drive.fetch)
    const ciphertext = Buffer.from('CIPHERTEXT-NOT-PLAINTEXT-0123456789'.repeat(20))

    await backend.putStream('blob-key-1', chunksOf(ciphertext))
    const stored = drive.storedBytes('blob-key-1')
    assert.exists(stored)
    assert.deepEqual(Buffer.from(stored!), ciphertext)
    const file = [...drive.files.values()][0]
    assert.equal(file.appProperties.agentoVault, '1')

    assert.isTrue(await backend.exists('blob-key-1'))
    assert.deepEqual(await collect(backend.getStream('blob-key-1')), ciphertext)
  })

  test('resumable upload sends multiple aligned chunks for a large stream', async ({ assert }) => {
    const drive = new FakeGoogleDrive()
    const backend = new GoogleDriveBackend(tokenSource(), drive.fetch)
    const data = Buffer.alloc(9 * 1024 * 1024 + 12345)
    for (let index = 0; index < data.length; index += 9973) {
      data[index] = index % 251
    }

    await backend.putStream('blob-large', chunksOf(data, 65536))
    assert.isAbove(drive.putCount, 1)
    // K050-R2: known totals on every chunk, non-final 308s, final 200.
    assert.match(drive.putRanges[0], /^bytes 0-\d+\/\d+$/)
    assert.include(drive.putRanges[0], `/${data.length}`)
    assert.include(
      drive.putRanges[drive.putRanges.length - 1],
      `-${data.length - 1}/${data.length}`
    )
    assert.deepEqual(Buffer.from(drive.storedBytes('blob-large')!), data)
    assert.deepEqual(await collect(backend.getStream('blob-large')), data)
  })

  test('K050-R2: a partial 308 ack resends only the missing slice from the spool', async ({
    assert,
  }) => {
    const drive = new FakeGoogleDrive()
    drive.partialAckOnFirstPut = 1000
    const backend = new GoogleDriveBackend(tokenSource(), drive.fetch)
    const data = Buffer.alloc(9 * 1024 * 1024, 7)
    await backend.putStream('blob-partial', chunksOf(data, 65536))
    assert.isAbove(drive.putCount, 1)
    assert.deepEqual(Buffer.from(drive.storedBytes('blob-partial')!), data)
  })

  test('K050-R2: zero-byte stream completes via the wildcard range PUT', async ({ assert }) => {
    const drive = new FakeGoogleDrive()
    const backend = new GoogleDriveBackend(tokenSource(), drive.fetch)
    async function* empty() {
      // yields nothing
    }
    await backend.putStream('blob-empty', empty())
    assert.deepEqual(drive.putRanges, ['bytes */0'])
    assert.equal(drive.storedBytes('blob-empty')?.length, 0)
    assert.isTrue(await backend.exists('blob-empty'))
    assert.deepEqual(await collect(backend.getStream('blob-empty')), Buffer.alloc(0))
  })

  test('K050-R1: fake rejects non-documented appProperties query forms', async ({ assert }) => {
    const drive = new FakeGoogleDrive()
    const bad = "name = 'x' and appProperties has {key='agentoVault' value='1'} and trashed = false"
    const res = await drive.fetch(
      `https://www.googleapis.com/drive/v3/files?q=${encodeURIComponent(bad)}`,
      { headers: { authorization: 'Bearer good-token' } }
    )
    assert.equal(res.status, 400)
  })

  test('K050-R4/R5: exists revalidates fresh; list 5xx is unavailable, never not-found', async ({
    assert,
  }) => {
    const drive = new FakeGoogleDrive()
    const backend = new GoogleDriveBackend(tokenSource(), drive.fetch)
    await backend.putStream('blob-live', chunksOf(Buffer.from('alive')))
    assert.isTrue(await backend.exists('blob-live'))
    // Populate the id cache via a download, then delete externally:
    // exists must NOT trust the memoised id.
    assert.deepEqual(await collect(backend.getStream('blob-live')), Buffer.from('alive'))
    drive.removeByName('blob-live')
    assert.isFalse(await backend.exists('blob-live'))
    // Download with a stale cached id surfaces Drive 404 → typed.
    await assert.rejects(
      () => collect(backend.getStream('blob-live')),
      StorageLocationUnavailableException
    )
    // A 5xx list answer is unavailable, not "missing".
    drive.failListWith500 = true
    await assert.rejects(() => backend.exists('blob-live'), StorageLocationUnavailableException)
  })

  test('a 401 triggers exactly one refresh and one retry, then succeeds', async ({ assert }) => {
    const drive = new FakeGoogleDrive()
    let refreshCalls = 0
    let currentToken = 'stale-token'
    const backend = new GoogleDriveBackend(
      tokenSource({
        accessToken: async () => currentToken,
        refreshAccessToken: async () => {
          refreshCalls++
          drive.validTokens.add('fresh-token')
          currentToken = 'fresh-token'
          return 'fresh-token'
        },
      }),
      drive.fetch
    )

    await backend.putStream('blob-401', chunksOf(Buffer.from('payload')))
    assert.equal(refreshCalls, 1)
    assert.deepEqual(await collect(backend.getStream('blob-401')), Buffer.from('payload'))
    assert.equal(refreshCalls, 1)
  })

  test('refresh failure and a second 401 surface StorageAuthExpired', async ({ assert }) => {
    const drive = new FakeGoogleDrive()
    const failing = new GoogleDriveBackend(
      tokenSource({
        accessToken: async () => 'stale-token',
        refreshAccessToken: async () => {
          throw new StorageAuthExpiredException()
        },
      }),
      drive.fetch
    )
    await assert.rejects(
      () => failing.putStream('blob-x', chunksOf(Buffer.from('x'))),
      StorageAuthExpiredException
    )

    const stubborn = new GoogleDriveBackend(
      tokenSource({
        accessToken: async () => 'stale-token',
        refreshAccessToken: async () => 'still-stale',
      }),
      drive.fetch
    )
    await assert.rejects(
      () => stubborn.putStream('blob-y', chunksOf(Buffer.from('y'))),
      StorageAuthExpiredException
    )
  })

  test('5xx answers surface StorageLocationUnavailable and keep source semantics', async ({
    assert,
  }) => {
    const drive = new FakeGoogleDrive()
    drive.failOnPutNumber = 1
    const backend = new GoogleDriveBackend(tokenSource(), drive.fetch)
    await assert.rejects(
      () => backend.putStream('blob-500', chunksOf(Buffer.from('data'))),
      StorageLocationUnavailableException
    )
    assert.isFalse(await backend.exists('blob-500'))
  })

  test('delete, listObjects and quota speak the Drive shapes', async ({ assert }) => {
    const drive = new FakeGoogleDrive()
    const backend = new GoogleDriveBackend(tokenSource(), drive.fetch)
    await backend.putStream('blob-a', chunksOf(Buffer.from('aaa')))
    await backend.putStream('blob-b', chunksOf(Buffer.from('bbb')))

    const objects = await backend.listObjects()
    assert.deepEqual(objects.map((object) => object.key).sort(), ['blob-a', 'blob-b'])
    const quota = await backend.quota()
    assert.equal(quota.limitBytes, 1000000000)
    assert.equal(quota.usageBytes, 1000)

    await backend.delete('blob-a')
    assert.isFalse(await backend.exists('blob-a'))
    await assert.rejects(
      () => collect(backend.getStream('blob-a')),
      StorageLocationUnavailableException
    )
    // Delete is idempotent for a missing key.
    await backend.delete('blob-a')
  })
})
