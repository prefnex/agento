import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from '@japa/runner'
import app from '@adonisjs/core/services/app'
import testUtils from '@adonisjs/core/services/test_utils'
import db from '@adonisjs/lucid/services/db'
import User from '#models/user'
import VaultFile from '#models/vault_file'
import VaultKeyService from '#services/keys/vault_key_service'
import BackendVaultFileBytesStore from '#services/vault/backend_vault_file_bytes_store'
import VaultTransferRepository from '#repositories/vault/vault_transfer_repository'
import VaultInvalidOperationException from '#exceptions/vault/vault_invalid_operation_exception'
import InstanceSetting from '#models/instance_setting'
import ActivityLog from '#models/activity_log'
import VaultService, { type VaultFileResource } from '#services/vault/vault_service'
import StorageBackendResolver from '#services/vault/storage_backend_resolver'
import StorageLocationService from '#services/vault/storage_location_service'
import VaultTransferService from '#services/vault/vault_transfer_service'
import UserSecretService from '#services/secrets/user_secret_service'
import OutboundDeliveryService from '#services/channels/outbound_delivery_service'
import { resetVaultFilesTableProbe } from '#repositories/keys/vault_key_repository'
import StorageAuthExpiredException from '#exceptions/vault/storage_auth_expired_exception'
import StorageLocationNotFoundException from '#exceptions/vault/storage_location_not_found_exception'
import StorageLocationUnavailableException from '#exceptions/vault/storage_location_unavailable_exception'
import VaultFileNotFoundException from '#exceptions/vault/vault_file_not_found_exception'
import VaultQuotaExceededException from '#exceptions/vault/vault_quota_exceeded_exception'
import { FakeGoogleDrive } from '../../fixtures/fake_google_drive.js'

let vaultRoot = ''
let drive = new FakeGoogleDrive()
let releaseOutboxHold: (() => void) | null = null

async function holdOutboxRowsPending(): Promise<void> {
  const queue = await app.container.make('queue')
  const originalEnqueue = queue.enqueue.bind(queue)
  queue.enqueue = async () => {
    throw new Error('test hold: keep the outbox row pending')
  }
  releaseOutboxHold = () => {
    queue.enqueue = originalEnqueue
  }
}

async function makeUser(email: string): Promise<User> {
  return User.create({
    fullName: 'Locations Tester',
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

async function* chunksOf(data: Uint8Array) {
  yield data
}

async function collect(stream: AsyncIterable<Uint8Array>): Promise<Buffer> {
  const parts: Uint8Array[] = []
  for await (const chunk of stream) {
    parts.push(chunk)
  }
  return Buffer.concat(parts)
}

async function uploadText(
  vault: VaultService,
  user: User,
  text: string,
  name: string
): Promise<VaultFileResource> {
  return vault.upload(actorFor(user), {
    name,
    mimeType: 'text/plain',
    declaredSizeBytes: Buffer.byteLength(text),
    source: chunksOf(Buffer.from(text)),
  })
}

async function dbNowBackdateTrash(fileId: string): Promise<void> {
  await db.rawQuery("UPDATE vault_files SET deleted_at = NOW() - INTERVAL '31 days' WHERE id = ?", [
    fileId,
  ])
}

async function downloadText(vault: VaultService, user: User, fileId: string): Promise<string> {
  const opened = await vault.download(actorFor(user), fileId)
  const bytes = await collect(opened.stream)
  return bytes.toString()
}

async function makeDriveSecrets(
  secrets: UserSecretService,
  user: User,
  accessValue = 'good-token',
  refreshValue = 'good-refresh',
  suffix = ''
) {
  const actor = actorFor(user)
  const access = await secrets.create(actor, {
    label: `Drive access${suffix}`,
    kind: 'oauth_access',
    allowedHost: 'www.googleapis.com',
    value: accessValue,
  })
  const refresh = await secrets.create(actor, {
    label: `Drive refresh${suffix}`,
    kind: 'oauth_refresh',
    allowedHost: 'oauth2.googleapis.com',
    value: refreshValue,
  })
  return { access, refresh }
}

async function makeDriveLocation(user: User, suffix = '') {
  const secrets = await app.container.make(UserSecretService)
  const locations = await app.container.make(StorageLocationService)
  const pair = await makeDriveSecrets(secrets, user, 'good-token', 'good-refresh', suffix)
  const location = await locations.createExternalLocation(actorFor(user), {
    accessSecretId: pair.access.id,
    refreshSecretId: pair.refresh.id,
  })
  return { locations, pair, location }
}

test.group('Storage locations + Drive transfers (K050)', (group) => {
  group.each.setup(() => {
    resetVaultFilesTableProbe()
    vaultRoot = mkdtempSync(join(tmpdir(), 'vault-k050-'))
    process.env.VAULT_STORAGE_DIR = vaultRoot
    drive = new FakeGoogleDrive()
    return async () => {
      const resolver = await app.container.make(StorageBackendResolver)
      resolver.setDriveFetchForTesting(null)
      releaseOutboxHold?.()
      releaseOutboxHold = null
      rmSync(vaultRoot, { recursive: true, force: true })
    }
  })
  group.each.setup(async () => {
    await holdOutboxRowsPending()
    const resolver = await app.container.make(StorageBackendResolver)
    resolver.setDriveFetchForTesting(drive.fetch)
    return testUtils.db().wrapInGlobalTransaction()
  })

  test('AC1/AC8: default switch affects only new files; external bytes skip managed quota', async ({
    assert,
  }) => {
    const vault = await app.container.make(VaultService)
    const locations = await app.container.make(StorageLocationService)
    const user = await makeUser('k050-ac1@test.local')

    const first = await uploadText(vault, user, 'managed-first', 'first.txt')
    const firstRow = await VaultFile.findOrFail(first.id)
    assert.exists(firstRow.locationId)
    assert.exists(firstRow.backendId)

    const { location } = await makeDriveLocation(user)
    await locations.setDefaultLocation(actorFor(user), location.id)
    const second = await uploadText(vault, user, 'drive-second-secret', 'second.txt')
    const secondRow = await VaultFile.findOrFail(second.id)
    assert.equal(secondRow.locationId, location.id)
    assert.isNull(secondRow.backendId)
    assert.isFalse(
      Buffer.from(drive.storedBytes(secondRow.storageKey) ?? '').includes(
        Buffer.from('drive-second-secret')
      ),
      'Drive blob must be opaque ciphertext'
    )

    // VLT-19: managed usage counts only the managed file.
    const usage = await vault.usageFor(actorFor(user))
    assert.equal(usage.usedBytes, Buffer.byteLength('managed-first'))

    // VLT-13: both download by id without naming a location.
    assert.equal(await downloadText(vault, user, first.id), 'managed-first')
    assert.equal(await downloadText(vault, user, second.id), 'drive-second-secret')

    // Switching back: only later uploads move.
    const managed = await vault.ensureManagedLocation(user.id)
    await locations.setDefaultLocation(actorFor(user), managed.id)
    const third = await uploadText(vault, user, 'managed-third', 'third.txt')
    const thirdRow = await VaultFile.findOrFail(third.id)
    assert.equal(thirdRow.locationId, managed.id)
    assert.equal(await downloadText(vault, user, second.id), 'drive-second-secret')
  })

  test('AC2/AC3: transfer managed→drive→managed verifies, deletes source last, downloads identical', async ({
    assert,
  }) => {
    const vault = await app.container.make(VaultService)
    const transfers = await app.container.make(VaultTransferService)
    const user = await makeUser('k050-ac3@test.local')
    const file = await uploadText(vault, user, 'round-trip-bytes', 'round.txt')
    const before = await VaultFile.findOrFail(file.id)

    const { location } = await makeDriveLocation(user)
    const toDrive = await transfers.startTransfer(actorFor(user), {
      fileId: file.id,
      toLocationId: location.id,
    })
    await transfers.runTransfer(toDrive.id)
    const onDrive = await VaultFile.findOrFail(file.id)
    assert.equal(onDrive.locationId, location.id)
    assert.isNull(onDrive.backendId)
    assert.notEqual(onDrive.storageKey, before.storageKey)
    assert.exists(drive.storedBytes(onDrive.storageKey))
    assert.equal(await downloadText(vault, user, file.id), 'round-trip-bytes')
    const doneDrive = await transfers.getTransfer(actorFor(user), toDrive.id)
    assert.equal(doneDrive.status, 'done')
    assert.equal(doneDrive.filesDone, 1)

    const managed = await vault.ensureManagedLocation(user.id)
    const back = await transfers.startTransfer(actorFor(user), {
      fileId: file.id,
      toLocationId: managed.id,
    })
    await transfers.runTransfer(back.id)
    const home = await VaultFile.findOrFail(file.id)
    assert.equal(home.locationId, managed.id)
    assert.exists(home.backendId)
    assert.isNull(drive.storedBytes(onDrive.storageKey), 'source Drive bytes deleted last')
    assert.equal(await downloadText(vault, user, file.id), 'round-trip-bytes')
  })

  test('AC3: interrupted transfer resumes and flipped files are not recopied', async ({
    assert,
  }) => {
    const vault = await app.container.make(VaultService)
    const locations = await app.container.make(StorageLocationService)
    const transfers = await app.container.make(VaultTransferService)
    const user = await makeUser('k050-resume@test.local')
    await uploadText(vault, user, 'file-c', 'c.txt')
    await uploadText(vault, user, 'file-d', 'd.txt')

    const { location } = await makeDriveLocation(user)
    // Whole-location transfer managed→drive, failing on the 2nd PUT.
    const managed = await vault.ensureManagedLocation(user.id)
    const transfer = await transfers.startTransfer(actorFor(user), {
      fromLocationId: managed.id,
      toLocationId: location.id,
    })
    drive.failOnPutNumber = 2
    await assert.rejects(() => transfers.runTransfer(transfer.id))
    const failed = await transfers.getTransfer(actorFor(user), transfer.id)
    assert.equal(failed.status, 'failed')
    assert.equal(failed.filesDone, 1)
    // The un-copied file survives available on the source.
    const rows = await VaultFile.query().where('user_id', user.id)
    const stillThere = rows.filter((row) => row.status === 'available')
    assert.isAtLeast(stillThere.length, 1)
    for (const row of stillThere) {
      const openedRow = await vault.download(actorFor(user), row.id)
      await collect(openedRow.stream)
    }

    drive.failOnPutNumber = null
    const successfulBefore = drive.successfulPuts.length
    await transfers.runTransfer(transfer.id)
    const done = await transfers.getTransfer(actorFor(user), transfer.id)
    assert.equal(done.status, 'done')
    assert.equal(done.filesDone, 2)
    // Resume copied only the remaining file.
    assert.equal(drive.successfulPuts.length - successfulBefore, 1)
    for (const name of ['c.txt', 'd.txt']) {
      const row = rows.find((candidate) => candidate.name === name)!
      assert.equal(await downloadText(vault, user, row.id), `file-${name[0].toLowerCase()}`)
      const flippedRow = await VaultFile.findOrFail(row.id)
      assert.equal(flippedRow.locationId, location.id)
    }
    void locations
  })

  test('AC4: transfer over the managed quota is refused before starting', async ({ assert }) => {
    const vault = await app.container.make(VaultService)
    const locations = await app.container.make(StorageLocationService)
    const transfers = await app.container.make(VaultTransferService)
    const user = await makeUser('k050-quota@test.local')
    const { location } = await makeDriveLocation(user)
    await locations.setDefaultLocation(actorFor(user), location.id)
    const file = await uploadText(vault, user, 'x'.repeat(100), 'big-drive.txt')

    await InstanceSetting.create({
      key: 'vault_managed_quota_bytes',
      value: { bytes: 10 },
      secretValueEncrypted: null,
    })
    const managed = await vault.ensureManagedLocation(user.id)
    await assert.rejects(
      () => transfers.startTransfer(actorFor(user), { fileId: file.id, toLocationId: managed.id }),
      VaultQuotaExceededException
    )
    assert.isNull(await transfers.activeTransfer(actorFor(user)))
    assert.equal(await downloadText(vault, user, file.id), 'x'.repeat(100))
  })

  test('AC5/AC7: disconnect abandon marks files lost; downloads and readForTask refuse typed', async ({
    assert,
  }) => {
    const vault = await app.container.make(VaultService)
    const locations = await app.container.make(StorageLocationService)
    const user = await makeUser('k050-abandon@test.local')
    const { location } = await makeDriveLocation(user)
    await locations.setDefaultLocation(actorFor(user), location.id)
    const file = await uploadText(vault, user, 'abandon-me', 'lost.txt')

    const result = await locations.disconnectLocation(actorFor(user), location.id, 'abandon')
    assert.equal(result.fileCount, 1)
    const row = await VaultFile.findOrFail(file.id)
    assert.equal(row.status, 'missing')

    const listed = await vault.listFiles(actorFor(user))
    assert.equal(listed.find((candidate) => candidate.id === file.id)?.status, 'missing')

    await assert.rejects(
      () => vault.download(actorFor(user), file.id),
      StorageLocationUnavailableException
    )
    await assert.rejects(
      () => vault.readForTask(user.id, file.id),
      StorageLocationUnavailableException
    )
    // The default fell back to managed, so uploads keep working.
    const after = await uploadText(vault, user, 'still-works', 'after.txt')
    const managed = await vault.ensureManagedLocation(user.id)
    const afterRow = await VaultFile.findOrFail(after.id)
    assert.equal(afterRow.locationId, managed.id)
  })

  test('AC5: disconnect move-all transfers to managed then marks disconnected', async ({
    assert,
  }) => {
    const vault = await app.container.make(VaultService)
    const locations = await app.container.make(StorageLocationService)
    const transfers = await app.container.make(VaultTransferService)
    const user = await makeUser('k050-moveall@test.local')
    const { location } = await makeDriveLocation(user)
    await locations.setDefaultLocation(actorFor(user), location.id)
    const file = await uploadText(vault, user, 'move-me-home', 'home.txt')

    const result = await locations.disconnectLocation(actorFor(user), location.id, 'move')
    assert.exists(result.transferId)
    await transfers.runTransfer(result.transferId!)

    const listed = await locations.listLocations(actorFor(user))
    assert.equal(listed.find((row) => row.id === location.id)?.status, 'disconnected')
    const row = await VaultFile.findOrFail(file.id)
    assert.notEqual(row.locationId, location.id)
    assert.equal(row.status, 'available')
    assert.equal(await downloadText(vault, user, file.id), 'move-me-home')
  })

  test('AC6: external deletion sweep marks missing, logs activity and notifies', async ({
    assert,
  }) => {
    const vault = await app.container.make(VaultService)
    const locations = await app.container.make(StorageLocationService)
    const user = await makeUser('k050-sweep@test.local')
    const { location } = await makeDriveLocation(user)
    await locations.setDefaultLocation(actorFor(user), location.id)
    const file = await uploadText(vault, user, 'deleted-outside', 'gone.txt')
    const row = await VaultFile.findOrFail(file.id)
    // K050-R4: populate the adapter id cache first — the sweep probe
    // must still revalidate against Drive, not trust the memoised id.
    assert.equal(await downloadText(vault, user, file.id), 'deleted-outside')
    drive.removeByName(row.storageKey)

    const sent: Array<{ kind?: string; text: string }> = []
    const fakeOutbound = {
      listOutboundIdentitiesForUser: async () => [
        {
          id: 'identity-1',
          userId: user.id,
          channel: 'telegram',
          externalId: '12345',
          notificationsEnabled: true,
          approvalsEnabled: true,
        },
      ],
      send: async (_identity: unknown, text: string, options: { kind?: string }) => {
        sent.push({ kind: options.kind, text })
        return { status: 'queued', deliveryKey: 'k', chunkCount: 1 }
      },
    }
    const originalOutbound = await app.container.make(OutboundDeliveryService)
    app.container.swap(OutboundDeliveryService, () => fakeOutbound as never)
    try {
      const sweeping = await app.container.make(StorageLocationService)
      const outcome = await sweeping.sweepExternalDeletions()
      assert.equal(outcome.missing, 1)
    } finally {
      app.container.swap(OutboundDeliveryService, () => originalOutbound)
    }

    const after = await VaultFile.findOrFail(file.id)
    assert.equal(after.status, 'missing')
    const activity = await ActivityLog.findByOrFail('action', 'vault_file.lost')
    assert.equal(activity.userId, user.id)
    assert.equal(sent.length, 1)
    assert.equal(sent[0].kind, 'security_notice')
    assert.include(sent[0].text, 'gone.txt')
    void locations
  })

  test('AC7: a stale access token refreshes once, persists rotated, and bad refresh refuses typed', async ({
    assert,
  }) => {
    const vault = await app.container.make(VaultService)
    const locations = await app.container.make(StorageLocationService)
    const secrets = await app.container.make(UserSecretService)
    const user = await makeUser('k050-refresh@test.local')

    const pair = await makeDriveSecrets(secrets, user, 'stale-token', 'good-refresh')
    const location = await locations.createExternalLocation(actorFor(user), {
      accessSecretId: pair.access.id,
      refreshSecretId: pair.refresh.id,
    })
    await locations.setDefaultLocation(actorFor(user), location.id)
    const file = await uploadText(vault, user, 'refresh-please', 'refreshed.txt')
    assert.equal(await downloadText(vault, user, file.id), 'refresh-please')
    assert.isAtLeast(drive.tokenCalls, 1)
    const rotated = await secrets.resolveForTool(user.id, pair.access.id, 'www.googleapis.com')
    assert.equal(rotated, 'new-token')

    const other = await makeUser('k050-refresh-bad@test.local')
    const badPair = await makeDriveSecrets(secrets, other, 'stale-token', 'bad-refresh', '-bad')
    const badLocation = await locations.createExternalLocation(actorFor(other), {
      accessSecretId: badPair.access.id,
      refreshSecretId: badPair.refresh.id,
    })
    await locations.setDefaultLocation(actorFor(other), badLocation.id)
    await assert.rejects(
      () => uploadText(vault, other, 'nope', 'nope.txt'),
      StorageAuthExpiredException
    )
  })

  test('cross-user isolation: foreign locations and files are not found', async ({ assert }) => {
    const vault = await app.container.make(VaultService)
    const locations = await app.container.make(StorageLocationService)
    const transfers = await app.container.make(VaultTransferService)
    const owner = await makeUser('k050-owner@test.local')
    const intruder = await makeUser('k050-intruder@test.local')
    const { location } = await makeDriveLocation(owner)
    const file = await uploadText(vault, owner, 'owner-only', 'owner.txt')

    await assert.rejects(
      () => locations.setDefaultLocation(actorFor(intruder), location.id),
      StorageLocationNotFoundException
    )
    await assert.rejects(
      () => locations.disconnectLocation(actorFor(intruder), location.id, 'abandon'),
      StorageLocationNotFoundException
    )
    await assert.rejects(
      () => vault.download(actorFor(intruder), file.id),
      VaultFileNotFoundException
    )
    await assert.rejects(() => vault.readForTask(intruder.id, file.id), VaultFileNotFoundException)
    const intruderManaged = await vault.ensureManagedLocation(intruder.id)
    await assert.rejects(
      () =>
        transfers.startTransfer(actorFor(intruder), {
          fileId: file.id,
          toLocationId: intruderManaged.id,
        }),
      VaultFileNotFoundException
    )
    // Location creation from someone else's secrets is refused.
    const secrets = await app.container.make(UserSecretService)
    const foreign = await makeDriveSecrets(secrets, owner, 'good-token', 'good-refresh', '-2')
    await assert.rejects(
      () =>
        locations.createExternalLocation(actorFor(intruder), {
          accessSecretId: foreign.access.id,
          refreshSecretId: foreign.refresh.id,
        }),
      /oauth access and refresh/
    )
  })

  test('K050-R5: sweep never marks missing when the Drive list answers 5xx', async ({ assert }) => {
    const vault = await app.container.make(VaultService)
    const locations = await app.container.make(StorageLocationService)
    const user = await makeUser('k050-r5@test.local')
    const { location } = await makeDriveLocation(user)
    await locations.setDefaultLocation(actorFor(user), location.id)
    const file = await uploadText(vault, user, 'still-here', 'here.txt')

    drive.failListWith500 = true
    const outcome = await locations.sweepExternalDeletions()
    assert.equal(outcome.missing, 0)
    const row = await VaultFile.findOrFail(file.id)
    assert.equal(row.status, 'available')
    drive.failListWith500 = false
    assert.equal(await downloadText(vault, user, file.id), 'still-here')
  })

  test('K050-R7: second disconnect move-all refused while a transfer is pending', async ({
    assert,
  }) => {
    const vault = await app.container.make(VaultService)
    const locations = await app.container.make(StorageLocationService)
    const user = await makeUser('k050-r7@test.local')
    const { location } = await makeDriveLocation(user)
    await locations.setDefaultLocation(actorFor(user), location.id)
    await uploadText(vault, user, 'move-me', 'move.txt')

    const first = await locations.disconnectLocation(actorFor(user), location.id, 'move')
    assert.exists(first.transferId)
    await assert.rejects(
      () => locations.disconnectLocation(actorFor(user), location.id, 'move'),
      VaultInvalidOperationException
    )
  })

  test('K050-R8: resume only from failed; a failed stamp never overwrites done', async ({
    assert,
  }) => {
    const vault = await app.container.make(VaultService)
    const transfers = await app.container.make(VaultTransferService)
    const user = await makeUser('k050-r8@test.local')
    const file = await uploadText(vault, user, 'resume-rules', 'resume.txt')
    const { location } = await makeDriveLocation(user)
    const transfer = await transfers.startTransfer(actorFor(user), {
      fileId: file.id,
      toLocationId: location.id,
    })
    // Pending: resume refused.
    await assert.rejects(
      () => transfers.resumeTransfer(actorFor(user), transfer.id),
      VaultInvalidOperationException
    )
    await transfers.runTransfer(transfer.id)
    // Done: resume refused, and markFailed is a conditional no-op.
    await assert.rejects(
      () => transfers.resumeTransfer(actorFor(user), transfer.id),
      VaultInvalidOperationException
    )
    const repo = new VaultTransferRepository()
    assert.isFalse(await repo.markFailed(user.id, transfer.id, 'late failure'))
    const afterFailedStamp = await transfers.getTransfer(actorFor(user), transfer.id)
    assert.equal(afterFailedStamp.status, 'done')
  })

  test('K050-Q1: missing files can be trashed, restored, and purged row-only', async ({
    assert,
  }) => {
    const vault = await app.container.make(VaultService)
    const locations = await app.container.make(StorageLocationService)
    const user = await makeUser('k050-q1@test.local')
    const { location } = await makeDriveLocation(user)
    await locations.setDefaultLocation(actorFor(user), location.id)
    const file = await uploadText(vault, user, 'lost-but-trashable', 'lost.txt')
    await locations.disconnectLocation(actorFor(user), location.id, 'abandon')

    await vault.trashFile(actorFor(user), file.id)
    const trashed = await vault.listFiles(actorFor(user), { trashed: true })
    assert.isTrue(trashed.some((candidate) => candidate.id === file.id))

    await vault.restoreFile(actorFor(user), file.id)
    const restored = await VaultFile.findOrFail(file.id)
    assert.equal(restored.status, 'missing')
    assert.isNull(restored.deletedAt)

    await vault.trashFile(actorFor(user), file.id)
    await dbNowBackdateTrash(file.id)
    const purged = await vault.purgeExpired()
    assert.isAtLeast(purged.trashed, 1)
    assert.isNull(await VaultFile.find(file.id))
  })

  test('external orphans: sweep deletes old row-less Drive objects, keeps young ones', async ({
    assert,
  }) => {
    const vault = await app.container.make(VaultService)
    const locations = await app.container.make(StorageLocationService)
    const user = await makeUser('k050-orphans@test.local')
    const { location } = await makeDriveLocation(user)
    await locations.setDefaultLocation(actorFor(user), location.id)
    await uploadText(vault, user, 'kept', 'kept.txt')

    drive.files.set('orphan-old', {
      id: 'orphan-old',
      name: 'orphan-old-key',
      bytes: new Uint8Array([1, 2, 3]),
      appProperties: { agentoVault: '1' },
      trashed: false,
      modifiedTime: new Date(Date.now() - 2 * 60 * 60 * 1000).toISOString(),
    })
    drive.files.set('orphan-young', {
      id: 'orphan-young',
      name: 'orphan-young-key',
      bytes: new Uint8Array([4, 5]),
      appProperties: { agentoVault: '1' },
      trashed: false,
      modifiedTime: new Date().toISOString(),
    })

    const outcome = await locations.sweepExternalDeletions()
    assert.equal(outcome.orphansDeleted, 1)
    assert.isFalse(drive.files.has('orphan-old'))
    assert.isTrue(drive.files.has('orphan-young'))
  })

  test('K050-R6: rotation drain interleaved with a transfer flip loses CAS safely, then retries', async ({
    assert,
  }) => {
    const vault = await app.container.make(VaultService)
    const keys = await app.container.make(VaultKeyService)
    const transfers = await app.container.make(VaultTransferService)
    const user = await makeUser('k050-r6@test.local')
    const plaintext = 'interleaved-rotation-and-transfer'
    const file = await uploadText(vault, user, plaintext, 'race.txt')
    const before = await VaultFile.findOrFail(file.id)

    const { location } = await makeDriveLocation(user)
    const transfer = await transfers.startTransfer(actorFor(user), {
      fileId: file.id,
      toLocationId: location.id,
    })

    await keys.rotate(actorFor(user), { reencryptFiles: true })

    const realStore = await app.container.make(BackendVaultFileBytesStore)
    let transferKey: string | null = null
    let interleaved = false
    const interleavingStore = {
      read: (address: Parameters<typeof realStore.read>[0]) => realStore.read(address),
      delete: (address: Parameters<typeof realStore.delete>[0]) => realStore.delete(address),
      write: async (
        address: Parameters<typeof realStore.write>[0],
        chunks: AsyncIterable<Uint8Array>
      ) => {
        await realStore.write(address, chunks)
        if (!interleaved && address.storageKey.includes('.rot-')) {
          interleaved = true
          // The transfer wins the race: it copies and flips the row
          // between rotation's temp write and its CAS swap.
          await transfers.runTransfer(transfer.id)
          const flippedRow = await VaultFile.findOrFail(file.id)
          transferKey = flippedRow.storageKey
        }
      },
    }
    await keys.drainRotation(user.id, { reencryptFiles: true, fileStore: interleavingStore })

    assert.isTrue(interleaved)
    const afterRace = await VaultFile.findOrFail(file.id)
    // Exactly one consistent triple: the transfer's Drive location +
    // its key survive untouched — rotation's bytes never landed (its
    // CAS lost on storage_key/backend/location), and the wrap that
    // remains matches those bytes, so the file decrypts. (The drain's
    // wrap pass may have rewrapped the same file key under pending;
    // what must NOT happen is rotation's temp key/wrap pairing.)
    assert.equal(afterRace.locationId, location.id)
    assert.equal(afterRace.storageKey, transferKey)
    assert.isNull(afterRace.backendId)
    assert.equal(await downloadText(vault, user, file.id), plaintext)
    void before
  })

  test('readForTask returns a decrypted stream for an available file (VLT-18 happy path)', async ({
    assert,
  }) => {
    const vault = await app.container.make(VaultService)
    const user = await makeUser('k050-readtask@test.local')
    const file = await uploadText(vault, user, 'task-bytes', 'task.txt')
    const opened = await vault.readForTask(user.id, file.id)
    const taskBytes = await collect(opened.stream)
    assert.equal(taskBytes.toString(), 'task-bytes')
  })
})
