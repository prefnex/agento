import { randomBytes, randomUUID } from 'node:crypto'
import { test } from '@japa/runner'
import app from '@adonisjs/core/services/app'
import testUtils from '@adonisjs/core/services/test_utils'
import db from '@adonisjs/lucid/services/db'
import sodium from 'libsodium-wrappers'
import User from '#models/user'
import UserKey from '#models/user_key'
import UserSecret from '#models/user_secret'
import ActivityLog from '#models/activity_log'
import type BullmqQueue from '#integrations/queue/bullmq_queue'
import { rotateVaultKeyJob } from '#jobs/vault/rotate_vault_key_job'
import VaultKeyService, {
  decryptVaultStream,
  encryptVaultStream,
} from '#services/keys/vault_key_service'
import { resetVaultFilesTableProbe } from '#repositories/keys/vault_key_repository'
import type { VaultFileAddress, VaultFileBytesStore } from '#services/keys/vault_file_bytes_store'
import UserSecretService from '#services/secrets/user_secret_service'
import VaultRotationInProgressException from '#exceptions/keys/vault_rotation_in_progress_exception'

const SECRET_VALUE = 'sk-vault-rotation-0123456789abcdef'

async function makeUser(email: string): Promise<User> {
  return User.create({
    fullName: 'Vault Tester',
    email,
    password: 'secret-password',
    role: 'user',
    status: 'active',
    locale: 'en',
  })
}

function actorFor(user: User) {
  return { userId: user.id, via: 'dashboard' as const }
}

async function sodiumDecrypt(
  rawKey: Uint8Array,
  ciphertext: Buffer,
  nonce: Buffer
): Promise<string> {
  await sodium.ready
  const plaintext = sodium.crypto_aead_xchacha20poly1305_ietf_decrypt(
    null,
    new Uint8Array(ciphertext),
    null,
    new Uint8Array(nonce),
    rawKey
  )
  return new TextDecoder().decode(plaintext)
}

async function createSecret(user: User, label: string, value = SECRET_VALUE) {
  const secrets = await app.container.make(UserSecretService)
  return secrets.create(actorFor(user), {
    label,
    kind: 'api_key',
    allowedHost: 'api.openai.com',
    value,
  })
}

test.group('VaultKeyService export (K048)', (group) => {
  group.each.setup(() => testUtils.db().wrapInGlobalTransaction())

  test('AC1: export bundle shape after re-auth-minted key; activity carries no key material', async ({
    assert,
  }) => {
    resetVaultFilesTableProbe()
    const vaultKeys = await app.container.make(VaultKeyService)
    const user = await makeUser('vault-export@test.local')
    await createSecret(user, 'OpenAI key')

    const bundle = await vaultKeys.exportBundle(actorFor(user))

    assert.equal(bundle.formatVersion, 1)
    assert.equal(bundle.algorithm, 'XChaCha20-Poly1305 (libsodium)')
    assert.lengthOf(Buffer.from(bundle.userKey, 'base64'), 32)
    // No vault tables yet (K049): stable empty list, never a crash.
    assert.deepEqual(bundle.wrappedFileKeys, [])

    const activity = await ActivityLog.findByOrFail('action', 'vault_key.exported')
    assert.equal(activity.userId, user.id)
    assert.deepEqual(activity.params, {})
    const serialized = JSON.stringify(activity.params)
    assert.notInclude(serialized, bundle.userKey)
    assert.notInclude(serialized, Buffer.from(bundle.userKey, 'base64').toString('hex'))
  })

  test('AC3: user A exported key cannot decrypt user B secret payload', async ({ assert }) => {
    const vaultKeys = await app.container.make(VaultKeyService)
    const secrets = await app.container.make(UserSecretService)
    const userA = await makeUser('vault-ac3-a@test.local')
    const userB = await makeUser('vault-ac3-b@test.local')
    await createSecret(userA, 'A key')
    const secretB = await createSecret(userB, 'B key')

    const bundleA = await vaultKeys.exportBundle(actorFor(userA))
    const rawA = new Uint8Array(Buffer.from(bundleA.userKey, 'base64'))

    // Direct decrypt attempt with A's key on B's ciphertext fails.
    await assert.rejects(() => sodiumDecrypt(rawA, secretB.ciphertext, secretB.nonce))

    // And B's own resolution still works.
    assert.equal(await secrets.resolveForTool(userB.id, secretB.id, 'api.openai.com'), SECRET_VALUE)
  })
})

test.group('VaultKeyService rotation (K048)', (group) => {
  group.each.setup(() => testUtils.db().wrapInGlobalTransaction())

  test('AC4: rotation re-encrypts secrets onto the new version, then retires the old', async ({
    assert,
  }) => {
    resetVaultFilesTableProbe()
    const vaultKeys = await app.container.make(VaultKeyService)
    const secrets = await app.container.make(UserSecretService)
    const user = await makeUser('vault-rotate@test.local')
    const secret = await createSecret(user, 'Rotating key')

    const before = await vaultKeys.exportBundle(actorFor(user))
    const oldRaw = new Uint8Array(Buffer.from(before.userKey, 'base64'))
    const oldCiphertext = Buffer.from(secret.ciphertext)

    const started = await vaultKeys.rotate(actorFor(user), { reencryptFiles: false })
    assert.equal(started.alreadyRotating, false)
    assert.equal(started.newVersion, 2)

    // Mid-rotation: pending successor exists, old version still active,
    // and rows still decrypt by their own user_key_id (mixed versions).
    const pendingMid = await UserKey.query()
      .where({ userId: user.id, status: 'pending' })
      .firstOrFail()
    assert.equal(pendingMid.version, 2)
    const activeMid = await UserKey.query()
      .where({ userId: user.id, status: 'active' })
      .firstOrFail()
    assert.equal(activeMid.version, 1)
    assert.equal(await secrets.resolveForTool(user.id, secret.id, 'api.openai.com'), SECRET_VALUE)

    // Export is refused while rotating (no single key unwraps all rows).
    await assert.rejects(
      () => vaultKeys.exportBundle(actorFor(user)),
      VaultRotationInProgressException
    )

    // A secret created mid-rotation lands on the still-active old
    // version and must be drained too.
    const lateSecret = await createSecret(user, 'Late key', 'sk-late-value-1234567890')
    const lateRow = await UserSecret.findByOrFail('id', lateSecret.id)
    assert.equal(lateRow.userKeyId, activeMid.id)

    // A second rotate call is idempotent while one is in flight.
    const again = await vaultKeys.rotate(actorFor(user), { reencryptFiles: true })
    assert.equal(again.alreadyRotating, true)
    assert.equal(again.newVersion, 2)
    assert.lengthOf(await UserKey.query().where({ userId: user.id, status: 'pending' }).exec(), 1)

    const statusMid = await vaultKeys.rotationStatus(user.id)
    assert.equal(statusMid.state, 'rotating')
    assert.isAtLeast(statusMid.total, 2)

    const done = await vaultKeys.drainRotation(user.id, { reencryptFiles: false })
    assert.equal(done.state, 'idle')

    const oldRow = await UserKey.findByOrFail('id', activeMid.id)
    assert.equal(oldRow.status, 'retired')
    const newActive = await UserKey.query()
      .where({ userId: user.id, status: 'active' })
      .firstOrFail()
    assert.equal(newActive.version, 2)
    assert.isNull(await UserKey.query().where({ userId: user.id, status: 'pending' }).first())

    for (const [id, value] of [
      [secret.id, SECRET_VALUE],
      [lateSecret.id, 'sk-late-value-1234567890'],
    ] as const) {
      const row = await UserSecret.findByOrFail('id', id)
      assert.equal(row.userKeyId, newActive.id)
      assert.isNotNull(row.rotatedAt)
      assert.equal(await secrets.resolveForTool(user.id, id, 'api.openai.com'), value)
      // Old ciphertext/key pairing is gone: the stored bytes no longer
      // decrypt under the retired key.
      await assert.rejects(() => sodiumDecrypt(oldRaw, row.ciphertext, row.nonce))
    }
    const storedAfter = await UserSecret.findByOrFail('id', secret.id)
    assert.notEqual(storedAfter.ciphertext.toString('hex'), oldCiphertext.toString('hex'))

    // Activity trail: rotated + completed, with flags only — never keys.
    const after = await vaultKeys.exportBundle(actorFor(user))
    const rotated = await ActivityLog.findByOrFail('action', 'vault_key.rotated')
    assert.equal((rotated.params as { reencryptFiles?: boolean }).reencryptFiles, false)
    const completed = await ActivityLog.findByOrFail('action', 'vault_key.rotation_completed')
    assert.equal(completed.userId, user.id)
    for (const entry of [rotated, completed]) {
      const serialized = JSON.stringify(entry.params)
      assert.notInclude(serialized, before.userKey)
      assert.notInclude(serialized, after.userKey)
      assert.notInclude(serialized, SECRET_VALUE)
    }
  })

  test('ENC-21 without vault tables is a recorded no-op rotation', async ({ assert }) => {
    resetVaultFilesTableProbe()
    const vaultKeys = await app.container.make(VaultKeyService)
    const secrets = await app.container.make(UserSecretService)
    const user = await makeUser('vault-enc21-noop@test.local')
    const secret = await createSecret(user, 'No vault key')
    const statusBefore = await vaultKeys.rotationStatus(user.id)
    assert.isFalse(statusBefore.hasVaultFiles)

    await vaultKeys.rotate(actorFor(user), { reencryptFiles: true })
    const done = await vaultKeys.drainRotation(user.id, { reencryptFiles: true })

    assert.equal(done.state, 'idle')
    assert.equal(await secrets.resolveForTool(user.id, secret.id, 'api.openai.com'), SECRET_VALUE)
    const completed = await ActivityLog.findByOrFail('action', 'vault_key.rotation_completed')
    assert.equal((completed.params as { reencryptFiles?: boolean }).reencryptFiles, true)
  })

  test('R1: rotate resumes a failed drain via the outbox; a waiting drain is left alone', async ({
    assert,
  }) => {
    resetVaultFilesTableProbe()
    const vaultKeys = await app.container.make(VaultKeyService)
    const user = await makeUser('vault-resume@test.local')
    await createSecret(user, 'Resume key')

    const queue = await app.container.make('queue')
    const originalGetJobState = queue.getJobState.bind(queue)
    const originalRemoveJob = queue.removeJob.bind(queue)
    const originalEnqueue = queue.enqueue.bind(queue)
    let jobState: string | undefined = 'failed'
    let removed = 0
    const enqueuedJobIds: Array<string | undefined> = []
    queue.getJobState = async () => jobState
    queue.removeJob = async () => {
      removed++
      return true
    }
    // Record outbox-driven enqueues instead of hitting Redis: inside
    // the global test transaction the savepoint commit fires the
    // outbox hook, which would enqueue for real and delete its row.
    queue.enqueue = async (_jobName: string, _payload: unknown, options?: { jobId?: string }) => {
      enqueuedJobIds.push(options?.jobId)
      return {} as Awaited<ReturnType<BullmqQueue['enqueue']>>
    }

    try {
      const first = await vaultKeys.rotate(actorFor(user), { reencryptFiles: false })
      assert.equal(first.alreadyRotating, false)
      assert.equal(first.resumed, false)

      const pending = await UserKey.query()
        .where({ userId: user.id, status: 'pending' })
        .firstOrFail()
      const stableJobId = `vault-rotate-${pending.id}`
      assert.lengthOf(enqueuedJobIds, 1)
      assert.equal(enqueuedJobIds[0], stableJobId)

      // Failed job → remove + re-enqueue through the outbox.
      const resumed = await vaultKeys.rotate(actorFor(user), { reencryptFiles: false })
      assert.equal(resumed.alreadyRotating, true)
      assert.equal(resumed.resumed, true)
      assert.equal(removed, 1)
      assert.lengthOf(enqueuedJobIds, 2)
      assert.equal(enqueuedJobIds[1], stableJobId)

      // Waiting job → genuinely running; nothing queued, nothing removed.
      jobState = 'waiting'
      const skipped = await vaultKeys.rotate(actorFor(user), { reencryptFiles: false })
      assert.equal(skipped.alreadyRotating, true)
      assert.equal(skipped.resumed, false)
      assert.equal(removed, 1)
      assert.lengthOf(enqueuedJobIds, 2)
    } finally {
      queue.getJobState = originalGetJobState
      queue.removeJob = originalRemoveJob
      queue.enqueue = originalEnqueue
    }
  })

  test('R1: exhausted job attempts record vault_key.rotation_failed with counts only', async ({
    assert,
  }) => {
    resetVaultFilesTableProbe()
    const vaultKeys = await app.container.make(VaultKeyService)
    const user = await makeUser('vault-failed@test.local')
    const secret = await createSecret(user, 'Doomed key')
    await vaultKeys.rotate(actorFor(user), { reencryptFiles: false })

    // Corrupt the payload so the drain cannot decrypt it.
    const row = await UserSecret.findByOrFail('id', secret.id)
    row.merge({ ciphertext: Buffer.from('not-valid-ciphertext-at-all') })
    await row.save()

    await assert.rejects(() =>
      rotateVaultKeyJob.handle(
        { userId: user.id, reencryptFiles: false },
        { version: 1, attempt: 3, maxAttempts: 3, isFinalAttempt: true }
      )
    )

    const failed = await ActivityLog.findByOrFail('action', 'vault_key.rotation_failed')
    assert.equal(failed.userId, user.id)
    const params = failed.params as { done?: number; total?: number }
    assert.equal(params.total, 1)
    assert.equal(typeof params.done, 'number')
    assert.notInclude(JSON.stringify(failed.params), SECRET_VALUE)
  })

  test('R8: a secret created concurrently with the drain never strands on the retired key', async ({
    assert,
  }) => {
    resetVaultFilesTableProbe()
    const vaultKeys = await app.container.make(VaultKeyService)
    const secrets = await app.container.make(UserSecretService)
    const user = await makeUser('vault-r8@test.local')
    const first = await createSecret(user, 'First key')
    const retiredAfter = await vaultKeys.rotate(actorFor(user), { reencryptFiles: false })
    assert.equal(retiredAfter.newVersion, 2)

    const drain = vaultKeys.drainRotation(user.id, { reencryptFiles: false })
    const create = createSecret(user, 'Concurrent key', 'sk-concurrent-value-123456')
    const settled = await Promise.allSettled([drain, create])
    const late = settled[1]
    assert.equal(late.status, 'fulfilled')
    const lateSecret = (late as PromiseFulfilledResult<Awaited<ReturnType<typeof createSecret>>>)
      .value

    // The job retry path: drain again until idle (no-op if the first
    // drain already swapped after the create committed on the new key).
    const status = await vaultKeys.rotationStatus(user.id)
    if (status.state === 'rotating') {
      const again = await vaultKeys
        .drainRotation(user.id, { reencryptFiles: false })
        .catch(() => null)
      void again
      const afterRetry = await vaultKeys.rotationStatus(user.id)
      assert.equal(afterRetry.state, 'idle')
    }

    const active = await UserKey.query().where({ userId: user.id, status: 'active' }).firstOrFail()
    const retired = await UserKey.query()
      .where({ userId: user.id, status: 'retired' })
      .firstOrFail()
    const lateRow = await UserSecret.findByOrFail('id', lateSecret.id)
    assert.equal(lateRow.userKeyId, active.id)
    assert.equal(
      await secrets.resolveForTool(user.id, lateSecret.id, 'api.openai.com'),
      'sk-concurrent-value-123456'
    )
    assert.equal(await secrets.resolveForTool(user.id, first.id, 'api.openai.com'), SECRET_VALUE)
    assert.isNull(
      await UserSecret.query().where({ userId: user.id, userKeyId: retired.id }).first()
    )
  })
})

/**
 * ENC-21 against a stub `vault_files` table (K049 has not landed):
 * created and dropped for real, outside the global transaction, so
 * the per-process table probe sees it. The stub carries exactly the
 * columns the K048 seam reads.
 */
test.group('VaultKeyService ENC-21 file re-encryption (K048)', () => {
  test('file bytes are re-encrypted under a fresh file key, old bytes deleted', async ({
    assert,
  }) => {
    resetVaultFilesTableProbe()
    const vaultKeys = await app.container.make(VaultKeyService)
    const user = await makeUser('vault-enc21@test.local')
    let fileId = ''

    try {
      await createSecret(user, 'ENC21 key')
      const bundle = await vaultKeys.exportBundle(actorFor(user))
      const userRaw = new Uint8Array(Buffer.from(bundle.userKey, 'base64'))
      const activeKey = await UserKey.query()
        .where({ userId: user.id, status: 'active' })
        .firstOrFail()

      await createVaultFilesStub()

      await sodium.ready
      const fileKey = sodium.randombytes_buf(32)
      const wrapNonce = sodium.randombytes_buf(24)
      const wrappedCipher = sodium.crypto_aead_xchacha20poly1305_ietf_encrypt(
        fileKey,
        null,
        null,
        wrapNonce,
        userRaw
      )
      const wrappedCombined = Buffer.concat([Buffer.from(wrapNonce), Buffer.from(wrappedCipher)])

      const plaintext = randomBytes(150_000)
      const encryptedParts: Uint8Array[] = []
      async function* source(): AsyncGenerator<Uint8Array> {
        yield plaintext
      }
      for await (const chunk of encryptVaultStream(new Uint8Array(fileKey), source())) {
        encryptedParts.push(chunk)
      }
      const encryptedBytes = Buffer.concat(encryptedParts.map((part) => Buffer.from(part)))

      const store = new MapMemoryStore()
      const storageKey = 'fixture-object-1'
      store.objects.set(storageKey, encryptedBytes)

      const summaryPlaintext = new TextEncoder().encode('Quarterly invoice summary')
      const summaryWrapped = await wrapKeyFor(userRaw, summaryPlaintext)

      fileId = randomUUID()
      await db.table('vault_files').insert({
        id: fileId,
        user_id: user.id,
        user_key_id: activeKey.id,
        storage_key: storageKey,
        wrapped_file_key: wrappedCombined,
        backend_id: 'backend-local-1',
        summary_encrypted: summaryWrapped,
      })

      // K048-R2: trashed and pending_upload rows exist in the table but
      // are invisible to export, counts, and the ENC-21 pass.
      const trashedId = randomUUID()
      const trashedKey = sodium.randombytes_buf(32)
      const trashedWrapped = await wrapKeyFor(userRaw, trashedKey)
      store.objects.set('trashed-object', Buffer.from('trashed bytes'))
      await db.table('vault_files').insert({
        id: trashedId,
        user_id: user.id,
        user_key_id: activeKey.id,
        storage_key: 'trashed-object',
        wrapped_file_key: trashedWrapped,
        deleted_at: new Date(),
      })
      const pendingUploadId = randomUUID()
      const pendingWrapped = await wrapKeyFor(userRaw, sodium.randombytes_buf(32))
      store.objects.set('pending-object', Buffer.from('pending bytes'))
      await db.table('vault_files').insert({
        id: pendingUploadId,
        user_id: user.id,
        user_key_id: activeKey.id,
        storage_key: 'pending-object',
        wrapped_file_key: pendingWrapped,
        status: 'pending_upload',
      })

      const statusAfterInsert = await vaultKeys.rotationStatus(user.id)
      assert.isTrue(statusAfterInsert.hasVaultFiles)
      // 1 secret + 1 live file; trashed/pending rows never counted.
      assert.equal(statusAfterInsert.total, 2)

      // Export sees the wrapped file key split nonce‖ciphertext.
      const exported = await vaultKeys.exportBundle(actorFor(user))
      assert.lengthOf(exported.wrappedFileKeys, 1)
      assert.equal(exported.wrappedFileKeys[0].fileId, fileId)
      assert.equal(
        exported.wrappedFileKeys[0].wrappedKey,
        Buffer.from(wrappedCipher).toString('base64')
      )
      assert.equal(exported.wrappedFileKeys[0].nonce, Buffer.from(wrapNonce).toString('base64'))

      await vaultKeys.rotate(actorFor(user), { reencryptFiles: true })
      await vaultKeys.drainRotation(user.id, { reencryptFiles: true, fileStore: store })

      const allRows = (await db.from('vault_files').where({ user_id: user.id })) as Array<{
        id: string
        storage_key: string
        wrapped_file_key: Buffer
        user_key_id: string
        summary_encrypted: Buffer | null
        deleted_at: Date | null
        status: string
      }>
      assert.lengthOf(allRows, 3)
      const row = allRows.find((candidate) => candidate.id === fileId)!
      const trashedRow = allRows.find((candidate) => candidate.id === trashedId)!
      const pendingRow = allRows.find((candidate) => candidate.id === pendingUploadId)!
      // Excluded rows are byte-identical: never re-wrapped, never moved.
      assert.equal(
        Buffer.from(trashedRow.wrapped_file_key).toString('hex'),
        trashedWrapped.toString('hex')
      )
      assert.equal(trashedRow.storage_key, 'trashed-object')
      assert.equal(
        Buffer.from(pendingRow.wrapped_file_key).toString('hex'),
        pendingWrapped.toString('hex')
      )
      assert.equal(pendingRow.storage_key, 'pending-object')
      assert.equal(
        Buffer.from(store.objects.get('trashed-object')!).toString('utf8'),
        'trashed bytes'
      )
      assert.equal(
        Buffer.from(store.objects.get('pending-object')!).toString('utf8'),
        'pending bytes'
      )
      // R3: the per-file backend address reached the store seam.
      assert.isTrue(store.addresses.some((address) => address.backendId === 'backend-local-1'))

      // Q1: the summary was re-encrypted onto the new key in the same
      // drain (decrypts under the new export key, not the old one).
      const summaryCombined = Buffer.from(row.summary_encrypted!)
      const bundleAfterDrain = await vaultKeys.exportBundle(actorFor(user))
      const summaryAfter = sodium.crypto_aead_xchacha20poly1305_ietf_decrypt(
        null,
        summaryCombined.subarray(24),
        null,
        summaryCombined.subarray(0, 24),
        new Uint8Array(Buffer.from(bundleAfterDrain.userKey, 'base64'))
      )
      assert.equal(new TextDecoder().decode(summaryAfter), 'Quarterly invoice summary')
      assert.throws(() =>
        sodium.crypto_aead_xchacha20poly1305_ietf_decrypt(
          null,
          summaryCombined.subarray(24),
          null,
          summaryCombined.subarray(0, 24),
          userRaw
        )
      )
      assert.notEqual(row.storage_key, storageKey)
      assert.notEqual(
        Buffer.from(row.wrapped_file_key).toString('hex'),
        wrappedCombined.toString('hex')
      )
      assert.isFalse(store.objects.has(storageKey))

      // New wrap + new bytes open under the NEW user key and a FRESH
      // file key; the old file key no longer opens the new bytes.
      const after = await vaultKeys.exportBundle(actorFor(user))
      const newUserRaw = new Uint8Array(Buffer.from(after.userKey, 'base64'))
      const combined = Buffer.from(row.wrapped_file_key)
      const freshFileKey = sodium.crypto_aead_xchacha20poly1305_ietf_decrypt(
        null,
        combined.subarray(24),
        null,
        combined.subarray(0, 24),
        newUserRaw
      )
      assert.notEqual(
        Buffer.from(freshFileKey).toString('hex'),
        Buffer.from(fileKey).toString('hex')
      )

      const decrypted: Uint8Array[] = []
      async function* newSource(): AsyncGenerator<Uint8Array> {
        yield store.objects.get(row.storage_key)!
      }
      for await (const chunk of decryptVaultStream(new Uint8Array(freshFileKey), newSource())) {
        decrypted.push(chunk)
      }
      assert.equal(
        Buffer.concat(decrypted.map((part) => Buffer.from(part))).toString('hex'),
        plaintext.toString('hex')
      )

      await assert.rejects(async () => {
        const parts: Uint8Array[] = []
        async function* oldSource(): AsyncGenerator<Uint8Array> {
          yield store.objects.get(row.storage_key)!
        }
        for await (const chunk of decryptVaultStream(new Uint8Array(fileKey), oldSource())) {
          parts.push(chunk)
        }
      })
    } finally {
      await dropVaultFilesStub()
      await User.query().where('id', user.id).delete()
    }
  })

  test('R10: bundle for A holds only A wrapped keys; A key cannot unwrap B file key', async ({
    assert,
  }) => {
    resetVaultFilesTableProbe()
    const vaultKeys = await app.container.make(VaultKeyService)
    const userA = await makeUser('vault-r10-a@test.local')
    const userB = await makeUser('vault-r10-b@test.local')
    const userC = await makeUser('vault-r10-c@test.local')

    try {
      await createSecret(userA, 'A secret')
      await createSecret(userB, 'B secret')
      await createSecret(userC, 'C secret')
      const bundleA = await vaultKeys.exportBundle(actorFor(userA))
      const bundleB = await vaultKeys.exportBundle(actorFor(userB))
      const bundleC = await vaultKeys.exportBundle(actorFor(userC))
      const rawA = new Uint8Array(Buffer.from(bundleA.userKey, 'base64'))
      const rawB = new Uint8Array(Buffer.from(bundleB.userKey, 'base64'))
      const rawC = new Uint8Array(Buffer.from(bundleC.userKey, 'base64'))

      await createVaultFilesStub()
      await sodium.ready
      const activeA = await UserKey.query()
        .where({ userId: userA.id, status: 'active' })
        .firstOrFail()
      const activeB = await UserKey.query()
        .where({ userId: userB.id, status: 'active' })
        .firstOrFail()
      const activeC = await UserKey.query()
        .where({ userId: userC.id, status: 'active' })
        .firstOrFail()

      const fileAId = randomUUID()
      const fileBId = randomUUID()
      const fileKeyB = sodium.randombytes_buf(32)
      const wrappedA = await wrapKeyFor(rawA, sodium.randombytes_buf(32))
      const wrappedB = await wrapKeyFor(rawB, fileKeyB)
      await db.table('vault_files').insert([
        {
          id: fileAId,
          user_id: userA.id,
          user_key_id: activeA.id,
          storage_key: 'a-object',
          wrapped_file_key: wrappedA,
        },
        {
          id: fileBId,
          user_id: userB.id,
          user_key_id: activeB.id,
          storage_key: 'b-object',
          wrapped_file_key: wrappedB,
        },
        {
          id: randomUUID(),
          user_id: userC.id,
          user_key_id: activeC.id,
          storage_key: 'c-trashed-object',
          wrapped_file_key: await wrapKeyFor(rawC, sodium.randombytes_buf(32)),
          deleted_at: new Date(),
        },
      ])

      const exportedA = await vaultKeys.exportBundle(actorFor(userA))
      assert.deepEqual(
        exportedA.wrappedFileKeys.map((entry) => entry.fileId),
        [fileAId]
      )

      // Direct libsodium attempt: A's key on B's wrapped file key fails.
      assert.throws(() =>
        sodium.crypto_aead_xchacha20poly1305_ietf_decrypt(
          null,
          wrappedB.subarray(24),
          null,
          wrappedB.subarray(0, 24),
          rawA
        )
      )
      const openedB = sodium.crypto_aead_xchacha20poly1305_ietf_decrypt(
        null,
        wrappedB.subarray(24),
        null,
        wrappedB.subarray(0, 24),
        rawB
      )
      assert.equal(Buffer.from(openedB).toString('hex'), Buffer.from(fileKeyB).toString('hex'))

      // R2: a user with only a trashed file has no vault files.
      const statusC = await vaultKeys.rotationStatus(userC.id)
      assert.isFalse(statusC.hasVaultFiles)
      assert.equal(statusC.total, 1)
    } finally {
      await dropVaultFilesStub()
      await User.query().whereIn('id', [userA.id, userB.id, userC.id]).delete()
    }
  })

  test('R6: ENC-21 run is bounded to one page, continuation completes the rest', async ({
    assert,
  }) => {
    resetVaultFilesTableProbe()
    const vaultKeys = await app.container.make(VaultKeyService)
    const user = await makeUser('vault-enc21-page@test.local')
    const total = 27

    try {
      await createSecret(user, 'Paging key')
      const bundle = await vaultKeys.exportBundle(actorFor(user))
      const userRaw = new Uint8Array(Buffer.from(bundle.userKey, 'base64'))
      const activeKey = await UserKey.query()
        .where({ userId: user.id, status: 'active' })
        .firstOrFail()

      await createVaultFilesStub()
      await sodium.ready
      const store = new MapMemoryStore()
      const originalKeys = new Map<string, string>()
      for (let i = 0; i < total; i++) {
        const fileId = randomUUID()
        const storageKey = `page-object-${i}`
        const fileKey = sodium.randombytes_buf(32)
        store.objects.set(
          storageKey,
          await encryptFixture(fileKey, Buffer.from(`paging-file-${i}`))
        )
        originalKeys.set(fileId, storageKey)
        await db.table('vault_files').insert({
          id: fileId,
          user_id: user.id,
          user_key_id: activeKey.id,
          storage_key: storageKey,
          wrapped_file_key: await wrapKeyFor(userRaw, fileKey),
        })
      }

      await vaultKeys.rotate(actorFor(user), { reencryptFiles: true })
      const firstRun = await vaultKeys.drainRotation(user.id, {
        reencryptFiles: true,
        fileStore: store,
      })
      assert.equal(firstRun.state, 'rotating')
      assert.isNotNull(firstRun.enc21NextCursor)
      assert.isNotNull(await UserKey.query().where({ userId: user.id, status: 'pending' }).first())

      const rowsAfterFirst = (await db.from('vault_files').where({ user_id: user.id })) as Array<{
        id: string
        storage_key: string
      }>
      const movedAfterFirst = rowsAfterFirst.filter(
        (row) => row.storage_key !== originalKeys.get(row.id)
      )
      assert.lengthOf(movedAfterFirst, 25)

      const secondRun = await vaultKeys.drainRotation(user.id, {
        reencryptFiles: true,
        fileStore: store,
        enc21Cursor: firstRun.enc21NextCursor,
      })
      assert.equal(secondRun.state, 'idle')

      const rowsAfterSecond = (await db.from('vault_files').where({ user_id: user.id })) as Array<{
        id: string
        storage_key: string
      }>
      const movedAfterSecond = rowsAfterSecond.filter(
        (row) => row.storage_key !== originalKeys.get(row.id)
      )
      assert.lengthOf(movedAfterSecond, total)
    } finally {
      await dropVaultFilesStub()
      await User.query().where('id', user.id).delete()
    }
  })
})

class MapMemoryStore implements VaultFileBytesStore {
  objects = new Map<string, Uint8Array>()
  addresses: VaultFileAddress[] = []

  async *read(address: VaultFileAddress): AsyncIterable<Uint8Array> {
    this.addresses.push({ ...address })
    const bytes = this.objects.get(address.storageKey)
    if (!bytes) {
      throw new Error(`missing object ${address.storageKey}`)
    }
    yield bytes
  }

  async write(address: VaultFileAddress, chunks: AsyncIterable<Uint8Array>): Promise<void> {
    this.addresses.push({ ...address })
    const parts: Uint8Array[] = []
    for await (const chunk of chunks) {
      parts.push(chunk)
    }
    this.objects.set(address.storageKey, Buffer.concat(parts.map((part) => Buffer.from(part))))
  }

  async delete(address: VaultFileAddress): Promise<void> {
    this.objects.delete(address.storageKey)
  }
}

const STUB_TABLE_SQL = `CREATE TABLE vault_files (
  id uuid PRIMARY KEY,
  user_id uuid NOT NULL,
  user_key_id uuid NOT NULL,
  storage_key text NOT NULL,
  wrapped_file_key bytea NOT NULL,
  backend_id text,
  summary_encrypted bytea,
  status text NOT NULL DEFAULT 'available',
  deleted_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now()
)`

async function createVaultFilesStub(): Promise<void> {
  // K049: the real `vault_files` table exists now (with dependents),
  // so set it aside instead of dropping it, and restore it after.
  await db
    .rawQuery('ALTER TABLE vault_files RENAME TO vault_files_backup_k048')
    .catch(() => undefined)
  await db.rawQuery('DROP TABLE IF EXISTS vault_files')
  await db.rawQuery(STUB_TABLE_SQL)
  resetVaultFilesTableProbe()
}

async function dropVaultFilesStub(): Promise<void> {
  await db.rawQuery('DROP TABLE IF EXISTS vault_files').catch(() => undefined)
  await db
    .rawQuery('ALTER TABLE vault_files_backup_k048 RENAME TO vault_files')
    .catch(() => undefined)
  resetVaultFilesTableProbe()
}

async function wrapKeyFor(rawUserKey: Uint8Array, key: Uint8Array): Promise<Buffer> {
  await sodium.ready
  const nonce = sodium.randombytes_buf(24)
  const ciphertext = sodium.crypto_aead_xchacha20poly1305_ietf_encrypt(
    key,
    null,
    null,
    nonce,
    rawUserKey
  )
  return Buffer.concat([Buffer.from(nonce), Buffer.from(ciphertext)])
}

async function encryptFixture(fileKey: Uint8Array, plaintext: Uint8Array): Promise<Buffer> {
  const parts: Uint8Array[] = []
  async function* source(): AsyncGenerator<Uint8Array> {
    yield plaintext
  }
  for await (const chunk of encryptVaultStream(fileKey, source())) {
    parts.push(chunk)
  }
  return Buffer.concat(parts.map((part) => Buffer.from(part)))
}
