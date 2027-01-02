import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from '@japa/runner'
import app from '@adonisjs/core/services/app'
import testUtils from '@adonisjs/core/services/test_utils'
import User from '#models/user'
import StorageBackend from '#models/storage_backend'
import VaultService from '#services/vault/vault_service'
import StorageBackendsService from '#services/vault/storage_backends_service'
import { resetVaultFilesTableProbe } from '#repositories/keys/vault_key_repository'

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

async function* chunksOf(data: Uint8Array) {
  yield data
}

async function collect(stream: AsyncIterable<Uint8Array>): Promise<Buffer> {
  const parts: Uint8Array[] = []
  for await (const chunk of stream) parts.push(chunk)
  return Buffer.concat(parts)
}

async function uploadText(vault: VaultService, user: User, text: string, name: string) {
  const data = Buffer.from(text)
  return vault.upload(
    { userId: user.id, via: 'dashboard' },
    {
      name,
      mimeType: 'text/plain',
      declaredSizeBytes: data.length,
      source: chunksOf(data),
      folderId: null,
    }
  )
}

test.group('Primary storage selection (K183)', (group) => {
  group.each.setup(() => {
    resetVaultFilesTableProbe()
    vaultRoot = mkdtempSync(join(tmpdir(), 'vault-k183-'))
    process.env.VAULT_STORAGE_DIR = vaultRoot
    return () => rmSync(vaultRoot, { recursive: true, force: true })
  })
  group.each.setup(() => testUtils.db().wrapInGlobalTransaction())

  test('AC4+AC3: one primary receives new managed files; files on other backends still download', async ({
    assert,
  }) => {
    const vault = await app.container.make(VaultService)
    const backends = await app.container.make(StorageBackendsService)
    const admin = await makeUser('k183-vault-admin@test.local', 'instance_admin')
    const user = await makeUser('k183-vault-user@test.local')
    const actor = { userId: admin.id, via: 'admin' as const }

    const seeded = await StorageBackend.query().orderBy('created_at', 'asc').firstOrFail()
    const second = await backends.create(actor, {
      name: 'Second disk',
      kind: 'local',
      weight: 1,
      config: {},
    })

    // Legacy file uploaded before any primary choice stays on its own backend.
    const legacyText = 'legacy bytes on whichever backend'
    const legacy = await uploadText(vault, user, legacyText, 'legacy.txt')
    assert.isNotNull(legacy.backendId)

    await backends.setPrimaryBackend(actor, second.id)
    assert.equal(await backends.getPrimaryBackendId(), second.id)
    const listed = await backends.list()
    assert.lengthOf(
      listed.filter((b) => b.isPrimary),
      1
    )
    assert.isTrue(listed.find((b) => b.id === second.id)?.isPrimary)

    const primaryText = 'new managed bytes go to primary'
    const onPrimary = await uploadText(vault, user, primaryText, 'primary.txt')
    assert.equal(onPrimary.backendId, second.id)

    // The legacy file still downloads from its original backend (AC3),
    // and so does the file now on the primary.
    const legacyDownload = await vault.download({ userId: user.id, via: 'dashboard' }, legacy.id)
    const legacyBytes = await collect(legacyDownload.stream)
    assert.equal(legacyBytes.toString(), legacyText)
    const primaryDownload = await vault.download(
      { userId: user.id, via: 'dashboard' },
      onPrimary.id
    )
    const primaryBytes = await collect(primaryDownload.stream)
    assert.equal(primaryBytes.toString(), primaryText)

    // Only active backends can become primary; the choice stays single.
    const drained = await backends.create(actor, {
      name: 'Draining disk',
      kind: 'local',
      status: 'draining',
      weight: 1,
      config: {},
    })
    await assert.rejects(() => backends.setPrimaryBackend(actor, drained.id))
    assert.equal(await backends.getPrimaryBackendId(), second.id)
    assert.equal(seeded.status, 'active')
  })
})
