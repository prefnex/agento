import { createHash, randomBytes } from 'node:crypto'
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  utimesSync,
  writeFileSync,
} from 'node:fs'
import { dirname } from 'node:path'
import { readdir } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from '@japa/runner'
import app from '@adonisjs/core/services/app'
import testUtils from '@adonisjs/core/services/test_utils'
import db from '@adonisjs/lucid/services/db'
import { DateTime } from 'luxon'
import User from '#models/user'
import VaultFile from '#models/vault_file'
import InstanceSetting from '#models/instance_setting'
import ActivityLog from '#models/activity_log'
import StorageBackend from '#models/storage_backend'
import VaultRepository from '#repositories/vault/vault_repository'
import VaultService from '#services/vault/vault_service'
import VaultKeyService from '#services/keys/vault_key_service'
import StorageBackendsService from '#services/vault/storage_backends_service'
import StorageBackendResolver, {
  buildS3DriverOptions,
} from '#services/vault/storage_backend_resolver'
import { StoreZipWriter } from '#services/vault/store_zip_writer'
import type { StorageBackend as StorageBackendContract } from '#contracts/storage_backend'
import SystemHealthService from '#services/system/system_health_service'
import { resetVaultFilesTableProbe } from '#repositories/keys/vault_key_repository'
import VaultFileNotFoundException from '#exceptions/vault/vault_file_not_found_exception'
import VaultQuotaExceededException from '#exceptions/vault/vault_quota_exceeded_exception'
import VaultFileTooLargeException from '#exceptions/vault/vault_file_too_large_exception'
import VaultNoBackendAvailableException from '#exceptions/vault/vault_no_backend_available_exception'
import VaultInvalidOperationException from '#exceptions/vault/vault_invalid_operation_exception'

let vaultRoot = ''

async function makeUser(email: string, role: string = 'user'): Promise<User> {
  return User.create({
    fullName: 'Vault Tester',
    email,
    password: 'secret-password',
    role,
    status: 'active',
    locale: 'en',
  })
}

function actorFor(user: User) {
  return { userId: user.id, via: 'dashboard' as const }
}

async function* chunksOf(data: Uint8Array, size = 8192) {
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

async function downloadBytes(vault: VaultService, user: User, fileId: string): Promise<Buffer> {
  const opened = await vault.download(actorFor(user), fileId)
  return collect(opened.stream)
}

async function uploadBytes(
  vault: VaultService,
  user: User,
  data: Buffer,
  name: string,
  mimeType = 'text/plain',
  extra: { folderId?: string | null; origin?: 'user' | 'generated' | 'draft' } = {}
): Promise<Awaited<ReturnType<VaultService['upload']>>> {
  return vault.upload(actorFor(user), {
    name,
    mimeType,
    declaredSizeBytes: data.length,
    source: chunksOf(data),
    folderId: extra.folderId ?? null,
    ...(extra.origin ? { origin: extra.origin } : {}),
  })
}

/**
 * Reads a STORE zip back (K049-R11: ZIP64-aware — sizes/offsets come
 * from the central ZIP64 extra field when the 32-bit fields are
 * sentinels, counts/offsets from the ZIP64 EOCD via its locator).
 */
function readZipEntries(zip: Buffer): Array<{ name: string; data: Buffer }> {
  const locator = zip.length - 22 - 20
  const eocd64Offset = Number(zip.readBigUInt64LE(locator + 8))
  const count = Number(zip.readBigUInt64LE(eocd64Offset + 32))
  let cursor = Number(zip.readBigUInt64LE(eocd64Offset + 48))
  const entries: Array<{ name: string; data: Buffer }> = []
  for (let i = 0; i < count; i++) {
    let size = zip.readUInt32LE(cursor + 20)
    let localOffset = zip.readUInt32LE(cursor + 42)
    const nameLength = zip.readUInt16LE(cursor + 28)
    const extraLength = zip.readUInt16LE(cursor + 30)
    const commentLength = zip.readUInt16LE(cursor + 32)
    const name = zip.subarray(cursor + 46, cursor + 46 + nameLength).toString('utf8')
    // ZIP64 extra (0x0001): values in order uncompressed, compressed,
    // offset — present only for fields holding the 32-bit sentinel.
    let extraCursor = cursor + 46 + nameLength
    const extraEnd = extraCursor + extraLength
    while (extraCursor < extraEnd) {
      const fieldId = zip.readUInt16LE(extraCursor)
      const fieldSize = zip.readUInt16LE(extraCursor + 2)
      if (fieldId === 0x0001) {
        let valueCursor = extraCursor + 4
        if (zip.readUInt32LE(cursor + 24) === 0xffffffff) valueCursor += 8
        if (size === 0xffffffff) {
          size = Number(zip.readBigUInt64LE(valueCursor))
          valueCursor += 8
        }
        if (localOffset === 0xffffffff) {
          localOffset = Number(zip.readBigUInt64LE(valueCursor))
        }
      }
      extraCursor += 4 + fieldSize
    }
    const localNameLength = zip.readUInt16LE(localOffset + 26)
    const localExtraLength = zip.readUInt16LE(localOffset + 28)
    const dataStart = localOffset + 30 + localNameLength + localExtraLength
    entries.push({ name, data: zip.subarray(dataStart, dataStart + size) })
    cursor = extraEnd + commentLength
  }
  return entries
}

test.group('VaultService upload/download (K049 AC1)', (group) => {
  group.each.setup(() => {
    resetVaultFilesTableProbe()
    vaultRoot = mkdtempSync(join(tmpdir(), 'vault-k049-'))
    process.env.VAULT_STORAGE_DIR = vaultRoot
    return () => rmSync(vaultRoot, { recursive: true, force: true })
  })
  group.each.setup(() => testUtils.db().wrapInGlobalTransaction())

  test('uploaded file stores ciphertext under a random key and downloads byte-identical', async ({
    assert,
  }) => {
    const vault = await app.container.make(VaultService)
    const user = await makeUser('vault-ac1@test.local')
    const plaintext = Buffer.from('top secret vault bytes '.repeat(40))

    const uploaded = await uploadBytes(vault, user, plaintext, 'notes.txt')
    assert.equal(uploaded.name, 'notes.txt')
    assert.equal(uploaded.sizeBytes, plaintext.length)
    assert.isNotNull(uploaded.backendId)

    const row = await VaultFile.findByOrFail('id', uploaded.id)
    assert.notInclude(row.storageKey, 'notes')
    const storedBytes = readFileSync(join(vaultRoot, String(row.backendId), row.storageKey))
    assert.isFalse(storedBytes.equals(plaintext))
    assert.isFalse(storedBytes.includes(Buffer.from('top secret')))
    // Canonical K048 format: 24B header + one stream per 64KiB + 17B tags.
    assert.equal(storedBytes.length, plaintext.length + 24 + 17)

    const downloaded = await vault.download(actorFor(user), uploaded.id)
    assert.deepEqual(await collect(downloaded.stream), plaintext)

    const activity = await ActivityLog.findBy('action', 'vault_file.uploaded')
    assert.equal(activity?.userId, user.id)
    assert.equal(activity?.params.fileName, 'notes.txt')
  })

  test('multi-chunk (>64KiB) and empty files round-trip; same content gets different keys', async ({
    assert,
  }) => {
    const vault = await app.container.make(VaultService)
    const user = await makeUser('vault-ac1b@test.local')
    const big = randomBytes(200 * 1024)
    const first = await uploadBytes(vault, user, big, 'big.bin', 'application/octet-stream')
    const second = await uploadBytes(vault, user, big, 'big-copy.bin', 'application/octet-stream')
    assert.deepEqual(await downloadBytes(vault, user, first.id), big)
    assert.deepEqual(await downloadBytes(vault, user, second.id), big)

    const rowA = await VaultFile.findByOrFail('id', first.id)
    const rowB = await VaultFile.findByOrFail('id', second.id)
    assert.notEqual(rowA.storageKey, rowB.storageKey)
    assert.notEqual(rowA.wrappedFileKey.toString('hex'), rowB.wrappedFileKey.toString('hex'))

    const empty = await uploadBytes(vault, user, Buffer.alloc(0), 'empty.txt')
    assert.deepEqual(await downloadBytes(vault, user, empty.id), Buffer.alloc(0))
  })

  test('pending_upload rows are invisible in lists and by id (FS-13)', async ({ assert }) => {
    const vault = await app.container.make(VaultService)
    const repo = await app.container.make(VaultRepository)
    const user = await makeUser('vault-pending@test.local')
    const keys = await app.container.make(VaultKeyService)
    const { keyId } = await keys.activeKeyForUpload(user.id)

    const pending = await repo.createFile({
      userId: user.id,
      folderId: null,
      backendId: null,
      userKeyId: keyId,
      name: 'half-uploaded.txt',
      mimeType: 'text/plain',
      sizeBytes: 10,
      storageKey: 'half-uploaded-key',
      wrappedFileKey: Buffer.alloc(72, 1),
      origin: 'user',
      draftExpiresAt: null,
    })

    const listed = await vault.listFiles(actorFor(user))
    assert.isFalse(listed.some((file) => file.id === pending.id))
    await assert.rejects(
      () => vault.getFile(actorFor(user), pending.id),
      VaultFileNotFoundException
    )
    await assert.rejects(
      () => vault.download(actorFor(user), pending.id),
      VaultFileNotFoundException
    )
  })

  test('ENC-21 rotation re-encryption still decrypts vault files through the backend store', async ({
    assert,
  }) => {
    const vault = await app.container.make(VaultService)
    const keys = await app.container.make(VaultKeyService)
    resetVaultFilesTableProbe()
    const user = await makeUser('vault-enc21@test.local')
    const plaintext = Buffer.from('rotate me '.repeat(9000))
    const uploaded = await uploadBytes(
      vault,
      user,
      plaintext,
      'rotate.bin',
      'application/octet-stream'
    )

    await keys.rotate(actorFor(user), { reencryptFiles: true })
    await keys.drainRotation(user.id, { reencryptFiles: true })

    const downloaded = await vault.download(actorFor(user), uploaded.id)
    assert.deepEqual(await collect(downloaded.stream), plaintext)
  })
})

test.group('VaultService trash, purge, drafts (K049 AC3)', (group) => {
  group.each.setup(() => {
    resetVaultFilesTableProbe()
    vaultRoot = mkdtempSync(join(tmpdir(), 'vault-k049-'))
    process.env.VAULT_STORAGE_DIR = vaultRoot
    return () => rmSync(vaultRoot, { recursive: true, force: true })
  })
  group.each.setup(() => testUtils.db().wrapInGlobalTransaction())

  test('trash hides, restore brings back, purge after 30d deletes bytes then row', async ({
    assert,
    cleanup,
  }) => {
    const vault = await app.container.make(VaultService)
    const user = await makeUser('vault-trash@test.local')
    const uploaded = await uploadBytes(vault, user, Buffer.from('trash me'), 'trash.txt')
    const row = await VaultFile.findByOrFail('id', uploaded.id)
    const objectPath = join(vaultRoot, String(row.backendId), row.storageKey)

    await vault.trashFile(actorFor(user), uploaded.id)
    const liveAfterTrash = await vault.listFiles(actorFor(user))
    assert.isFalse(liveAfterTrash.some((f) => f.id === uploaded.id))
    const trashedList = await vault.listFiles(actorFor(user), { trashed: true })
    assert.isTrue(trashedList.some((f) => f.id === uploaded.id))
    await assert.rejects(
      () => vault.download(actorFor(user), uploaded.id),
      VaultFileNotFoundException
    )

    await vault.restoreFile(actorFor(user), uploaded.id)
    const liveAfterRestore = await vault.listFiles(actorFor(user))
    assert.isTrue(liveAfterRestore.some((f) => f.id === uploaded.id))

    await vault.trashFile(actorFor(user), uploaded.id)
    await db.rawQuery(
      "UPDATE vault_files SET deleted_at = NOW() - INTERVAL '31 days' WHERE id = ?",
      [uploaded.id]
    )

    // Order check: when the byte delete runs, the row must still exist.
    const rowExistedAtByteDelete: boolean[] = []
    const fakeBackend: StorageBackendContract = {
      putStream: async () => undefined,
      getStream: async function* () {},
      delete: async () => {
        rowExistedAtByteDelete.push((await VaultFile.find(uploaded.id)) !== null)
        if (existsSync(objectPath)) {
          rmSync(objectPath)
        }
      },
      exists: async () => false,
      listObjects: async () => [],
    }
    const fakeResolver = {
      resolve: async () => fakeBackend,
      resolveById: async () => fakeBackend,
      defaultLocalBackend: () => fakeBackend,
    }
    app.container.swap(StorageBackendResolver, () => fakeResolver as never)
    cleanup(() => app.container.restore(StorageBackendResolver))

    const purgingVault = await app.container.make(VaultService)
    const result = await purgingVault.purgeExpired()
    assert.equal(result.trashed, 1)
    assert.deepEqual(rowExistedAtByteDelete, [true])
    assert.isNull(await VaultFile.find(uploaded.id))
    assert.isFalse(existsSync(objectPath))
  })

  test('draft purge removes drafts older than 7 days and keeps young ones', async ({ assert }) => {
    const vault = await app.container.make(VaultService)
    const user = await makeUser('vault-draft@test.local')
    const old = await uploadBytes(vault, user, Buffer.from('old draft'), 'old.txt', 'text/plain', {
      origin: 'draft',
    })
    const young = await uploadBytes(
      vault,
      user,
      Buffer.from('young draft'),
      'young.txt',
      'text/plain',
      {
        origin: 'draft',
      }
    )
    await db.rawQuery(
      "UPDATE vault_files SET draft_expires_at = NOW() - INTERVAL '1 day' WHERE id = ?",
      [old.id]
    )

    const result = await vault.purgeExpired()
    assert.equal(result.drafts, 1)
    assert.isNull(await VaultFile.find(old.id))
    assert.isNotNull(await VaultFile.find(young.id))
  })
})

test.group('VaultService quotas and listing (K049 AC4/AC5)', (group) => {
  group.each.setup(() => {
    resetVaultFilesTableProbe()
    vaultRoot = mkdtempSync(join(tmpdir(), 'vault-k049-'))
    process.env.VAULT_STORAGE_DIR = vaultRoot
    return () => rmSync(vaultRoot, { recursive: true, force: true })
  })
  group.each.setup(() => testUtils.db().wrapInGlobalTransaction())

  test('per-file cap refuses before streaming: no backend object, no row', async ({ assert }) => {
    const vault = await app.container.make(VaultService)
    const user = await makeUser('vault-cap@test.local')
    await InstanceSetting.create({
      key: 'vault_max_file_size_bytes',
      value: { bytes: 10 },
      secretValueEncrypted: null,
    })

    await assert.rejects(
      () => uploadBytes(vault, user, Buffer.alloc(11), 'too-big.txt'),
      VaultFileTooLargeException
    )
    const capCount = await VaultFile.query().where('user_id', user.id).count('* as total').first()
    assert.equal(Number(capCount?.$extras.total ?? 0), 0)
    const objectsAfterRefusal = await readdir(vaultRoot)
    assert.deepEqual(objectsAfterRefusal.length, 0)
  })

  test('managed quota refuses before streaming and excludes trashed rows', async ({ assert }) => {
    const vault = await app.container.make(VaultService)
    const user = await makeUser('vault-quota@test.local')
    await InstanceSetting.create({
      key: 'vault_managed_quota_bytes',
      value: { bytes: 10 },
      secretValueEncrypted: null,
    })

    const kept = await uploadBytes(vault, user, Buffer.alloc(8), 'kept.txt')
    await assert.rejects(
      () => uploadBytes(vault, user, Buffer.alloc(3), 'overflow.txt'),
      VaultQuotaExceededException
    )
    const quotaCount = await VaultFile.query().where('user_id', user.id).count('* as total').first()
    assert.equal(Number(quotaCount?.$extras.total ?? 0), 1)

    // Trashing frees the quota (trashed rows are not counted).
    await vault.trashFile(actorFor(user), kept.id)
    const replacement = await uploadBytes(vault, user, Buffer.alloc(9), 'replacement.txt')
    assert.equal(replacement.name, 'replacement.txt')
  })

  test('type views filter by media_kind and by origin generated', async ({ assert }) => {
    const vault = await app.container.make(VaultService)
    const user = await makeUser('vault-types@test.local')
    await uploadBytes(vault, user, Buffer.from('png-bytes'), 'photo.png', 'image/png')
    await uploadBytes(vault, user, Buffer.from('%PDF-1.4'), 'doc.pdf', 'application/pdf')
    await uploadBytes(vault, user, Buffer.from('made by agent'), 'answer.txt', 'text/plain', {
      origin: 'generated',
    })

    const images = await vault.listFiles(actorFor(user), { mediaKind: 'image' })
    assert.deepEqual(
      images.map((f) => f.name),
      ['photo.png']
    )
    const docs = await vault.listFiles(actorFor(user), { mediaKind: 'document' })
    assert.deepEqual(docs.map((f) => f.name).sort(), ['answer.txt', 'doc.pdf'])
    const generated = await vault.listFiles(actorFor(user), { origin: 'generated' })
    assert.deepEqual(
      generated.map((f) => f.name),
      ['answer.txt']
    )
    const searched = await vault.listFiles(actorFor(user), { search: 'photo' })
    assert.deepEqual(
      searched.map((f) => f.name),
      ['photo.png']
    )
  })

  test('folders: create, move file in, rename, delete trashes contents', async ({ assert }) => {
    const vault = await app.container.make(VaultService)
    const user = await makeUser('vault-folders@test.local')
    const folder = await vault.createFolder(actorFor(user), { name: 'Receipts' })
    const uploaded = await uploadBytes(vault, user, Buffer.from('bill'), 'bill.txt')
    await vault.moveFile(actorFor(user), uploaded.id, folder.id)
    const inFolder = await vault.listFiles(actorFor(user), { folderId: folder.id })
    assert.deepEqual(
      inFolder.map((f) => f.id),
      [uploaded.id]
    )
    await vault.renameFile(actorFor(user), uploaded.id, 'bill-2026.txt')
    const renamed = await vault.getFile(actorFor(user), uploaded.id)
    assert.equal(renamed.name, 'bill-2026.txt')

    await vault.deleteFolder(actorFor(user), folder.id)
    const trashedAfterFolderDelete = await vault.listFiles(actorFor(user), { trashed: true })
    assert.isTrue(trashedAfterFolderDelete.some((f) => f.id === uploaded.id))
  })

  test('cross-user isolation: foreign file is 404 everywhere', async ({ assert }) => {
    const vault = await app.container.make(VaultService)
    const owner = await makeUser('vault-owner@test.local')
    const intruder = await makeUser('vault-intruder@test.local')
    const uploaded = await uploadBytes(vault, owner, Buffer.from('mine'), 'mine.txt')

    await assert.rejects(
      () => vault.download(actorFor(intruder), uploaded.id),
      VaultFileNotFoundException
    )
    await assert.rejects(
      () => vault.trashFile(actorFor(intruder), uploaded.id),
      VaultFileNotFoundException
    )
    assert.deepEqual(await vault.listFiles(actorFor(intruder)), [])
    assert.isNotNull(await VaultFile.find(uploaded.id))
  })

  test('no active backend refuses the upload', async ({ assert }) => {
    const vault = await app.container.make(VaultService)
    const user = await makeUser('vault-nobackend@test.local')
    const seeded = await StorageBackend.query().where('kind', 'local').firstOrFail()
    seeded.status = 'draining'
    await seeded.save()

    await assert.rejects(
      () => uploadBytes(vault, user, Buffer.from('x'), 'x.txt'),
      VaultNoBackendAvailableException
    )
  })
})

test.group('VaultService download-all and support-open (K049 AC6/AC7)', (group) => {
  group.each.setup(() => {
    resetVaultFilesTableProbe()
    vaultRoot = mkdtempSync(join(tmpdir(), 'vault-k049-'))
    process.env.VAULT_STORAGE_DIR = vaultRoot
    return () => rmSync(vaultRoot, { recursive: true, force: true })
  })
  group.each.setup(() => testUtils.db().wrapInGlobalTransaction())

  test('download-all zip carries decrypted files behind a single-use token', async ({ assert }) => {
    const vault = await app.container.make(VaultService)
    const user = await makeUser('vault-dlall@test.local')
    await uploadBytes(vault, user, Buffer.from('first file'), 'a.txt')
    await uploadBytes(vault, user, Buffer.from('second file '.repeat(5000)), 'b.txt')

    const { token } = await vault.requestDownloadAll(actorFor(user))
    assert.equal(await vault.downloadAllStatus(actorFor(user), token), 'pending')

    const archiveKey = createHash('sha256').update(token).digest('hex')
    const built = await vault.buildDownloadAll(user.id, archiveKey)
    assert.equal(built, 2)
    assert.equal(await vault.downloadAllStatus(actorFor(user), token), 'ready')

    const { path } = await vault.consumeDownloadAll(actorFor(user), token)
    const entries = readZipEntries(readFileSync(path)).sort((x, y) => x.name.localeCompare(y.name))
    assert.deepEqual(
      entries.map((e) => e.name),
      ['a.txt', 'b.txt']
    )
    assert.equal(entries[0].data.toString('utf8'), 'first file')
    assert.equal(entries[1].data.toString('utf8'), 'second file '.repeat(5000))

    await assert.rejects(
      () => vault.consumeDownloadAll(actorFor(user), token),
      VaultFileNotFoundException
    )
    assert.equal(await vault.downloadAllStatus(actorFor(user), token), 'expired')
  })

  test('support-open requires a reason and writes a user-visible activity', async ({ assert }) => {
    const vault = await app.container.make(VaultService)
    const owner = await makeUser('vault-support-owner@test.local')
    const admin = await makeUser('vault-support-admin@test.local', 'instance_admin')
    const uploaded = await uploadBytes(vault, owner, Buffer.from('support me'), 'support.txt')
    const adminActor = { userId: admin.id, via: 'admin' as const }

    await assert.rejects(
      () => vault.openForSupport(adminActor, owner.id, uploaded.id, '  '),
      VaultInvalidOperationException
    )

    const opened = await vault.openForSupport(
      adminActor,
      owner.id,
      uploaded.id,
      'Lost access to account'
    )
    const openedText = await collect(opened.stream)
    assert.equal(openedText.toString('utf8'), 'support me')

    const activity = await ActivityLog.findBy('action', 'vault_file.support_opened')
    assert.equal(activity?.userId, owner.id)
    assert.equal(activity?.decisionSource, 'instance_admin')
    assert.equal(activity?.params.reason, 'Lost access to account')
    assert.equal(activity?.params.fileName, 'support.txt')
    assert.equal(activity?.params.adminId, admin.id)
  })
})

test.group('Vault reconciler and seed (K049 AC8)', (group) => {
  group.each.setup(() => {
    resetVaultFilesTableProbe()
    vaultRoot = mkdtempSync(join(tmpdir(), 'vault-k049-'))
    process.env.VAULT_STORAGE_DIR = vaultRoot
    return () => rmSync(vaultRoot, { recursive: true, force: true })
  })
  group.each.setup(() => testUtils.db().wrapInGlobalTransaction())

  test('orphan reconciler: stuck pending rolled back, orphan bytes deleted, broken row kept+logged', async ({
    assert,
  }) => {
    const vault = await app.container.make(VaultService)
    const repo = await app.container.make(VaultRepository)
    const keys = await app.container.make(VaultKeyService)
    const user = await makeUser('vault-reconcile@test.local')
    const { keyId } = await keys.activeKeyForUpload(user.id)
    const seeded = await StorageBackend.query().where('kind', 'local').firstOrFail()

    // Stuck pending upload (>1h) with bytes on disk.
    const pending = await repo.createFile({
      userId: user.id,
      folderId: null,
      backendId: seeded.id,
      userKeyId: keyId,
      name: 'stuck.txt',
      mimeType: 'text/plain',
      sizeBytes: 4,
      storageKey: 'stuck-pending-object',
      wrappedFileKey: Buffer.alloc(72, 2),
      origin: 'user',
      draftExpiresAt: null,
    })
    const stuckPath = join(vaultRoot, seeded.id, 'stuck-pending-object')
    mkdirSync(dirname(stuckPath), { recursive: true })
    writeFileSync(stuckPath, Buffer.from('junk'))
    await db.rawQuery(
      "UPDATE vault_files SET created_at = NOW() - INTERVAL '2 hours' WHERE id = ?",
      [pending.id]
    )

    // Planted orphan object (old) without any row.
    const orphanPath = join(vaultRoot, seeded.id, 'orphaned-object')
    writeFileSync(orphanPath, Buffer.from('orphan'))
    const twoHoursAgo = new Date(Date.now() - 2 * 60 * 60 * 1000)
    utimesSync(orphanPath, twoHoursAgo, twoHoursAgo)

    // Broken available row: bytes deleted underneath it.
    const broken = await uploadBytes(vault, user, Buffer.from('broken'), 'broken.txt')
    const brokenRow = await VaultFile.findByOrFail('id', broken.id)
    rmSync(join(vaultRoot, String(brokenRow.backendId), brokenRow.storageKey))

    const result = await vault.reconcileOrphans()
    assert.equal(result.pendingRolledBack, 1)
    assert.isTrue(result.orphansDeleted >= 1)
    assert.deepEqual(result.missingFileIds, [broken.id])

    assert.isNull(await VaultFile.find(pending.id))
    assert.isFalse(existsSync(stuckPath))
    assert.isFalse(existsSync(orphanPath))
    assert.isNotNull(await VaultFile.find(broken.id))
  })

  test('seeded local backend exists and SCL-13 check follows the active count', async ({
    assert,
  }) => {
    const backends = await app.container.make(StorageBackendsService)
    const list = await backends.list()
    const seeded = list.find((b) => b.name === 'Local disk')
    assert.isDefined(seeded)
    assert.equal(seeded?.kind, 'local')
    assert.equal(seeded?.status, 'active')
    assert.isTrue((await backends.countActive()) >= 1)

    const health = new SystemHealthService({
      extensionState: async () => ({ created: [], available: [] }),
      pingRedis: async () => undefined,
      probeQueues: async () => ({ waiting: 0, oldestWaitingAt: null }),
      masterKeyConfigured: async () => true,
      countChatReadyProviders: async () => 0,
      countEmbeddingReadyProviders: async () => 0,
      telegramConfigured: async () => false,
      mailConfigured: async () => false,
      diskWarnPercent: async () => 10,
      readDiskFreePercent: async () => 50,
      countActiveStorageBackends: async () => 0,
    })
    const missingChecks = await health.runChecks()
    const missing = missingChecks.find((c) => c.key === 'storage_backends')
    assert.equal(missing?.status, 'missing')
    assert.equal(missing?.actionRoute, 'admin.storageBackends.show')

    const healthy = new SystemHealthService({
      extensionState: async () => ({ created: [], available: [] }),
      pingRedis: async () => undefined,
      probeQueues: async () => ({ waiting: 0, oldestWaitingAt: null }),
      masterKeyConfigured: async () => true,
      countChatReadyProviders: async () => 0,
      countEmbeddingReadyProviders: async () => 0,
      telegramConfigured: async () => false,
      mailConfigured: async () => false,
      diskWarnPercent: async () => 10,
      readDiskFreePercent: async () => 50,
      countActiveStorageBackends: async () => 1,
    })
    const okChecks = await healthy.runChecks()
    const ok = okChecks.find((c) => c.key === 'storage_backends')
    assert.equal(ok?.status, 'ok')
    assert.equal(DateTime.now().isValid, true)
  })
})

test.group('Vault backends isolation, S3 options, ZIP64 (K049-R1/R2/R11)', (group) => {
  group.each.setup(() => {
    resetVaultFilesTableProbe()
    vaultRoot = mkdtempSync(join(tmpdir(), 'vault-k049-'))
    process.env.VAULT_STORAGE_DIR = vaultRoot
    return () => rmSync(vaultRoot, { recursive: true, force: true })
  })
  group.each.setup(() => testUtils.db().wrapInGlobalTransaction())

  test("R1: two local backends (one blank path) survive each other's reconcile", async ({
    assert,
  }) => {
    const vault = await app.container.make(VaultService)
    const backends = await app.container.make(StorageBackendsService)
    const user = await makeUser('vault-r1@test.local')
    const seeded = await StorageBackend.query().where('kind', 'local').firstOrFail()
    const second = await backends.create(actorFor(user), {
      name: 'Second disk',
      kind: 'local',
      weight: 1,
      config: {},
    })

    await backends.update(actorFor(user), seeded.id, { status: 'draining' })
    const onSecond = await uploadBytes(vault, user, Buffer.from('second'), 'second.txt')
    const onSecondRow = await VaultFile.findByOrFail('id', onSecond.id)
    assert.equal(onSecondRow.backendId, second.id)

    await backends.update(actorFor(user), second.id, { status: 'draining' })
    await backends.update(actorFor(user), seeded.id, { status: 'active' })
    const onSeeded = await uploadBytes(vault, user, Buffer.from('seeded'), 'seeded.txt')
    const onSeededRow = await VaultFile.findByOrFail('id', onSeeded.id)
    assert.equal(onSeededRow.backendId, seeded.id)

    await backends.update(actorFor(user), second.id, { status: 'active' })
    await vault.reconcileOrphans()

    assert.deepEqual(await downloadBytes(vault, user, onSecond.id), Buffer.from('second'))
    assert.deepEqual(await downloadBytes(vault, user, onSeeded.id), Buffer.from('seeded'))
  })

  test('R1: null-backend row object survives reconcile and still downloads', async ({ assert }) => {
    const vault = await app.container.make(VaultService)
    const user = await makeUser('vault-r1-null@test.local')
    const uploaded = await uploadBytes(vault, user, Buffer.from('orphaned backend'), 'null.txt')
    const row = await VaultFile.findByOrFail('id', uploaded.id)
    const objectPath = join(vaultRoot, String(row.backendId), row.storageKey)

    await db.rawQuery('UPDATE vault_files SET backend_id = NULL WHERE id = ?', [uploaded.id])
    await vault.reconcileOrphans()
    assert.isTrue(existsSync(objectPath))
    assert.deepEqual(await downloadBytes(vault, user, uploaded.id), Buffer.from('orphaned backend'))
  })

  test('R2: S3 driver options default supportsACL false and pass stored values through', async ({
    assert,
  }) => {
    const base = {
      region: 'eu-west-1',
      bucket: 'vault-bucket',
      accessKeyId: 'AKIAEXAMPLE',
      secretAccessKey: 'secret',
    }
    // Construction seam: buildS3DriverOptions is exactly what the
    // resolver hands to `new S3Driver(...)`.
    assert.equal(buildS3DriverOptions(base).supportsACL, false)
    assert.equal(buildS3DriverOptions({ ...base, supportsACL: true }).supportsACL, true)
    const withPathStyle = buildS3DriverOptions({ ...base, forcePathStyle: true }) as Record<
      string,
      unknown
    >
    assert.equal(withPathStyle.forcePathStyle, true)
  })

  test('R11: forceZip64 writer emits sentinel encodings that parse back', async ({ assert }) => {
    const parts: Buffer[] = []
    const writer = new StoreZipWriter(
      async (chunk) => {
        parts.push(Buffer.from(chunk))
      },
      { forceZip64: true }
    )
    await writer.addEntry({
      name: 'small.txt',
      source: chunksOf(Buffer.from('zip64 small content')),
    })
    await writer.addEntry({
      name: 'second.txt',
      source: chunksOf(Buffer.from('zip64 second content '.repeat(100))),
    })
    await writer.finish()

    const zip = Buffer.concat(parts)
    // ZIP64 EOCD signature present; classic EOCD carries sentinels.
    assert.isTrue(zip.includes(Buffer.from([0x50, 0x4b, 0x06, 0x06])))
    const entries = readZipEntries(zip)
    assert.deepEqual(
      entries.map((e) => e.name),
      ['small.txt', 'second.txt']
    )
    assert.equal(entries[0].data.toString('utf8'), 'zip64 small content')
    assert.equal(entries[1].data.toString('utf8'), 'zip64 second content '.repeat(100))
  })
})
