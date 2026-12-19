import { createHash } from 'node:crypto'
import { mkdtempSync, readdirSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from '@japa/runner'
import app from '@adonisjs/core/services/app'
import testUtils from '@adonisjs/core/services/test_utils'
import { TOTP } from 'otpauth'
import { DateTime } from 'luxon'
import User from '#models/user'
import ActivityLog from '#models/activity_log'
import ChannelIdentity from '#models/channel_identity'
import Message from '#models/message'
import VaultFile from '#models/vault_file'
import StorageBackend from '#models/storage_backend'
import { decryptBackendConfig } from '#services/vault/storage_backend_resolver'
import DeviceService from '#services/account/device_service'
import TwoFactorService from '#services/account/two_factor_service'
import VaultService from '#services/vault/vault_service'
import StorageBackendsService from '#services/vault/storage_backends_service'

let vaultRoot = ''

async function authSessionFor(user: User): Promise<Record<string, string | number>> {
  const devices = await app.container.make(DeviceService)
  const deviceId = await devices.registerSignIn(user.id, { userAgent: null, ip: null })
  return { auth_web: user.id, deviceId }
}

async function createUser(email: string, role = 'user'): Promise<User> {
  const user = await User.create({
    fullName: 'Vault Dashboard Tester',
    email,
    password: 'secret-password',
    role,
    status: 'active',
    locale: 'en',
  })
  if (role === 'instance_admin') {
    // Instance admins funnel to 2FA setup under the mandate (ACC-08).
    const service = await app.container.make(TwoFactorService)
    const actor = { userId: user.id, via: 'dashboard' as const }
    const setup = await service.beginSetup(actor, Date.now())
    await service.confirmSetup(
      actor,
      TOTP.generate({ secret: setup.manualSecret }),
      setup.encryptedPendingSecret,
      Date.now(),
      Date.now() + 15 * 60_000
    )
  }
  return user
}

function actorFor(user: User) {
  return { userId: user.id, via: 'dashboard' as const }
}

const TELEGRAM_SECRET_HEADER = 'x-telegram-bot-api-secret-token'

/** Holds after-commit enqueues so ingest rows stay pending (K034 pattern). */
async function holdOutboxRowsPending(): Promise<() => void> {
  const queue = await app.container.make('queue')
  const originalEnqueue = queue.enqueue.bind(queue)
  queue.enqueue = async () => {
    throw new Error('test hold: keep the outbox row pending')
  }
  return () => {
    queue.enqueue = originalEnqueue
  }
}

async function* chunksOf(data: Uint8Array) {
  yield data
}

test.group('Vault dashboard (K049)', (group) => {
  group.each.setup(() => {
    vaultRoot = mkdtempSync(join(tmpdir(), 'vault-k049-web-'))
    process.env.VAULT_STORAGE_DIR = vaultRoot
    return () => rmSync(vaultRoot, { recursive: true, force: true })
  })
  group.each.setup(() => testUtils.db().wrapInGlobalTransaction())

  test('GET /vault renders files, folders, usage; guests redirect', async ({ assert, client }) => {
    const vault = await app.container.make(VaultService)
    const user = await createUser('vault-dash@test.local')
    const folder = await vault.createFolder(actorFor(user), { name: 'Docs' })
    await vault.upload(actorFor(user), {
      name: 'hello.txt',
      mimeType: 'text/plain',
      declaredSizeBytes: 5,
      source: chunksOf(Buffer.from('hello')),
      folderId: folder.id,
    })

    const guest = await client.get('/vault').redirects(0)
    guest.assertStatus(302)
    guest.assertHeader('location', '/login')

    const page = await client
      .get('/vault')
      .withSession(await authSessionFor(user))
      .withInertia()
    page.assertStatus(200)
    page.assertInertiaComponent('vault/index')
    const files = page.inertiaProps.files as Array<Record<string, unknown>>
    assert.equal(files.length, 1)
    assert.equal(files[0].name, 'hello.txt')
    assert.equal(files[0].mediaKind, 'document')
    // K049-R10/K050: physical backend internals never reach the page
    // props; the lost-state `status` and own-location id do.
    assert.isUndefined(files[0].backendId)
    assert.equal(files[0].status, 'available')
    assert.isString(files[0].locationId)
    const locationProps = page.inertiaProps.locations as Array<Record<string, unknown>>
    assert.lengthOf(locationProps, 1)
    assert.equal(locationProps[0].kind, 'managed')
    assert.equal(locationProps[0].isDefault, true)
    assert.equal(page.inertiaProps.usedBytes, 5)
    assert.equal(page.inertiaProps.currentBackendName, 'Local disk')
    const folders = page.inertiaProps.folders as Array<Record<string, unknown>>
    assert.equal(folders[0].name, 'Docs')

    const filtered = await client
      .get('/vault?type=image')
      .withSession(await authSessionFor(user))
      .withInertia()
    assert.deepEqual(filtered.inertiaProps.files, [])
  })

  test('multipart upload lands encrypted and downloads byte-identical; foreign user 404', async ({
    assert,
    client,
  }) => {
    const user = await createUser('vault-upload@test.local')
    const other = await createUser('vault-upload-other@test.local')
    const payload = Buffer.from('multipart secret content')

    const posted = await client
      .post('/vault/files')
      .withSession(await authSessionFor(user))
      .file('file', payload, { filename: 'upload.txt', contentType: 'text/plain' })
      .withCsrfToken()
      .redirects(0)
    posted.assertStatus(302)

    const page = await client
      .get('/vault')
      .withSession(await authSessionFor(user))
      .withInertia()
    const files = page.inertiaProps.files as Array<{ id: string; name: string }>
    assert.lengthOf(files, 1)
    const fileId = files[0].id

    const download = await client
      .get(`/vault/files/${fileId}/download`)
      .withSession(await authSessionFor(user))
    download.assertStatus(200)
    assert.include(download.header('content-disposition') ?? '', 'attachment')
    assert.equal(download.text(), payload.toString('utf8'))

    const foreign = await client
      .get(`/vault/files/${fileId}/download`)
      .withSession(await authSessionFor(other))
    foreign.assertStatus(404)
  })

  test('download-all token downloads the zip once, then 404', async ({ assert, client }) => {
    const vault = await app.container.make(VaultService)
    const user = await createUser('vault-dlall-web@test.local')
    await vault.upload(actorFor(user), {
      name: 'zipped.txt',
      mimeType: 'text/plain',
      declaredSizeBytes: 6,
      source: chunksOf(Buffer.from('zipped')),
    })

    const { token } = await vault.requestDownloadAll(actorFor(user))
    const archiveKey = createHash('sha256').update(token).digest('hex')
    await vault.buildDownloadAll(user.id, archiveKey)

    const first = await client
      .get(`/vault/download-all/${token}`)
      .withSession(await authSessionFor(user))
    first.assertStatus(200)
    first.assertHeader('content-type', 'application/zip')
    assert.isAbove(Number(first.header('content-length') ?? first.text().length), 60)

    const second = await client
      .get(`/vault/download-all/${token}`)
      .withSession(await authSessionFor(user))
    second.assertStatus(404)
  })

  test('AC2/R7: a Telegram document message creates no vault row and no stored object', async ({
    assert,
    client,
  }) => {
    const releaseOutboxHold = await holdOutboxRowsPending()
    try {
      const user = await User.create({
        fullName: 'Vault AC2 Tester',
        email: 'vault-ac2@test.local',
        password: 'secret-password',
        emailVerifiedAt: DateTime.now(),
      })
      await ChannelIdentity.create({
        userId: user.id,
        channel: 'telegram',
        externalId: '777777',
        displayName: 'Vault AC2 Tester',
        notificationsEnabled: true,
        approvalsEnabled: true,
        linkedAt: DateTime.now(),
      })

      const response = await client
        .post('/telegram/webhook')
        .header(TELEGRAM_SECRET_HEADER, 'test-webhook-secret')
        .json({
          update_id: 900000099,
          message: {
            message_id: 7001,
            from: { id: 777777, is_bot: false, first_name: 'Omar' },
            chat: { id: 777777, type: 'private' },
            date: 1797638300,
            caption: 'the rental contract',
            document: {
              file_id: 'doc-file-id',
              file_unique_id: 'doc-unique-id',
              file_name: 'contract.pdf',
              mime_type: 'application/pdf',
              file_size: 999,
            },
          },
        })
        .redirects(0)
      response.assertStatus(200)

      // The ingest path ran (attachment summary recorded)…
      const message = await Message.findByOrFail('externalMessageId', '7001')
      assert.equal(message.inputType, 'file')
      // …but nothing entered the vault: no row, no stored object.
      const vaultRowCount = await VaultFile.query()
        .where('user_id', user.id)
        .count('* as total')
        .first()
      assert.equal(Number(vaultRowCount?.$extras.total ?? 0), 0)
      assert.deepEqual(readdirSync(vaultRoot, { recursive: true }), [])
    } finally {
      releaseOutboxHold()
    }
  })

  test('support-open: admin + reason streams the file and logs user-visible activity', async ({
    assert,
    client,
  }) => {
    const vault = await app.container.make(VaultService)
    const owner = await createUser('vault-support-web-owner@test.local')
    const admin = await createUser('vault-support-web-admin@test.local', 'instance_admin')
    const regular = await createUser('vault-support-web-user@test.local')
    const uploaded = await vault.upload(actorFor(owner), {
      name: 'needed.txt',
      mimeType: 'text/plain',
      declaredSizeBytes: 6,
      source: chunksOf(Buffer.from('needed')),
    })

    const denied = await client
      .post('/admin/vault/support-open')
      .withSession(await authSessionFor(regular))
      .form({ userId: owner.id, fileId: uploaded.id, reason: 'Lost access' })
      .withCsrfToken()
      .redirects(0)
    denied.assertStatus(403)

    const noReason = await client
      .post('/admin/vault/support-open')
      .withSession(await authSessionFor(admin))
      .form({ userId: owner.id, fileId: uploaded.id, reason: '' })
      .withCsrfToken()
      .redirects(0)
    // Validation failure redirects back with errors; nothing was opened.
    noReason.assertStatus(302)
    assert.isNull(await ActivityLog.findBy('action', 'vault_file.support_opened'))

    const opened = await client
      .post('/admin/vault/support-open')
      .withSession(await authSessionFor(admin))
      .form({ userId: owner.id, fileId: uploaded.id, reason: 'Lost access to account' })
      .withCsrfToken()
      .redirects(0)
    opened.assertStatus(200)
    assert.equal(opened.text(), 'needed')

    const activity = await ActivityLog.findBy('action', 'vault_file.support_opened')
    assert.equal(activity?.userId, owner.id)
    assert.equal(activity?.params.reason, 'Lost access to account')
  })
})

test.group('Admin storage backends (K049)', (group) => {
  group.each.setup(() => testUtils.db().wrapInGlobalTransaction())

  test('admin lists the seeded backend; config never reaches props; regular user denied', async ({
    assert,
    client,
  }) => {
    const admin = await createUser('vault-admin-list@test.local', 'instance_admin')
    const regular = await createUser('vault-admin-regular@test.local')

    const denied = await client
      .get('/admin/storage-backends')
      .withSession(await authSessionFor(regular))
    denied.assertStatus(403)

    const page = await client
      .get('/admin/storage-backends')
      .withSession(await authSessionFor(admin))
      .withInertia()
    page.assertStatus(200)
    page.assertInertiaComponent('admin/storage_backends')
    const backends = page.inertiaProps.backends as Array<Record<string, unknown>>
    assert.isTrue(backends.some((b) => b.name === 'Local disk' && b.kind === 'local'))
    assert.isFalse(JSON.stringify(backends).includes('configEncrypted'))
  })

  test('admin creates an s3 backend (secrets encrypted, never echoed) and updates weight', async ({
    assert,
    client,
  }) => {
    const admin = await createUser('vault-admin-create@test.local', 'instance_admin')

    const created = await client
      .post('/admin/storage-backends')
      .withSession(await authSessionFor(admin))
      .form({
        name: 'Archive bucket',
        kind: 's3',
        weight: 2,
        region: 'eu-west-1',
        bucket: 'vault-archive',
        accessKeyId: 'AKIAEXAMPLE',
        secretAccessKey: 'super-secret-key',
        forcePathStyle: true,
        supportsACL: true,
      })
      .withCsrfToken()
      .redirects(0)
    created.assertStatus(302)

    const page = await client
      .get('/admin/storage-backends')
      .withSession(await authSessionFor(admin))
      .withInertia()
    const backends = page.inertiaProps.backends as Array<Record<string, unknown>>
    const bucket = backends.find((b) => b.name === 'Archive bucket')
    assert.isDefined(bucket)
    assert.equal(bucket?.weight, 2)
    assert.isFalse(JSON.stringify(backends).includes('super-secret-key'))
    assert.isFalse(JSON.stringify(backends).includes('AKIAEXAMPLE'))

    // K049-R2/R4: the stored config carries the ticked options.
    const bucketRow = await StorageBackend.findByOrFail('id', bucket?.id as string)
    const storedConfig = decryptBackendConfig<Record<string, unknown>>(bucketRow.configEncrypted)
    assert.equal(storedConfig.forcePathStyle, true)
    assert.equal(storedConfig.supportsACL, true)

    const updated = await client
      .patch(`/admin/storage-backends/${bucket?.id}`)
      .withSession(await authSessionFor(admin))
      .form({ weight: 5, status: 'read_only' })
      .withCsrfToken()
      .redirects(0)
    updated.assertStatus(302)

    const after = await client
      .get('/admin/storage-backends')
      .withSession(await authSessionFor(admin))
      .withInertia()
    const found = (after.inertiaProps.backends as Array<Record<string, unknown>>).find(
      (b) => b.name === 'Archive bucket'
    )
    assert.equal(found?.weight, 5)
    assert.equal(found?.status, 'read_only')
  })

  test('R3: limits endpoint writes vault settings and clearing restores defaults', async ({
    assert,
    client,
  }) => {
    const admin = await createUser('vault-admin-limits@test.local', 'instance_admin')
    const backends = await app.container.make(StorageBackendsService)

    const set = await client
      .patch('/admin/storage-backends/limits')
      .withSession(await authSessionFor(admin))
      .form({ maxFileSizeBytes: 12345, managedQuotaBytes: 999999 })
      .withCsrfToken()
      .redirects(0)
    set.assertStatus(302)
    assert.deepEqual(await backends.getLimits(), {
      maxFileSizeBytes: 12345,
      managedQuotaBytes: 999999,
    })

    const page = await client
      .get('/admin/storage-backends')
      .withSession(await authSessionFor(admin))
      .withInertia()
    assert.equal(page.inertiaProps.vaultLimits.maxFileSizeBytes, 12345)

    const cleared = await client
      .patch('/admin/storage-backends/limits')
      .withSession(await authSessionFor(admin))
      .form({ maxFileSizeBytes: '' })
      .withCsrfToken()
      .redirects(0)
    cleared.assertStatus(302)
    const clearedLimits = await backends.getLimits()
    assert.equal(clearedLimits.maxFileSizeBytes, null)
  })
})
