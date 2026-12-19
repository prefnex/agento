import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from '@japa/runner'
import app from '@adonisjs/core/services/app'
import testUtils from '@adonisjs/core/services/test_utils'
import User from '#models/user'
import VaultFileEmbedding from '#models/vault_file_embedding'
import DeviceService from '#services/account/device_service'
import ThemeService from '#services/appearance/theme_service'
import FileUnderstandingService from '#services/vault/file_understanding_service'
import VaultService from '#services/vault/vault_service'
import PgVectorStore from '#integrations/vector/pgvector_store'

let vaultRoot = ''

async function authSessionFor(user: User): Promise<Record<string, string | number>> {
  const devices = await app.container.make(DeviceService)
  const deviceId = await devices.registerSignIn(user.id, { userAgent: null, ip: null })
  return { auth_web: user.id, deviceId }
}

/** Holds after-commit enqueues so outbox rows stay pending (K049 pattern). */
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

async function* chunksOf(data: Buffer) {
  yield data
}

test.group('Vault deep-search toggle HTTP (K051 R3)', (group) => {
  group.each.setup(() => {
    vaultRoot = mkdtempSync(join(tmpdir(), 'vault-k051-deep-'))
    process.env.VAULT_STORAGE_DIR = vaultRoot
    return () => rmSync(vaultRoot, { recursive: true, force: true })
  })
  group.each.setup(() => testUtils.db().wrapInGlobalTransaction())

  test('PATCH without the enabled field turns deep search OFF: pref flips, chunk rows deleted, props reflect', async ({
    assert,
    client,
  }) => {
    const releaseHold = await holdOutboxRowsPending()
    try {
      const user = await User.create({
        fullName: 'Deep Toggle Tester',
        email: 'deep-toggle@test.local',
        password: 'secret-password',
        role: 'user',
        status: 'active',
        locale: 'en',
      })
      const actor = { userId: user.id, via: 'dashboard' as const }
      const vault = await app.container.make(VaultService)
      const uploaded = await vault.upload(actor, {
        name: 'lease.txt',
        mimeType: 'text/plain',
        declaredSizeBytes: 5,
        source: chunksOf(Buffer.from('hello')),
        folderId: null,
        origin: 'user',
      })

      // Seed summary + chunk embedding rows directly via the store.
      const store = new PgVectorStore()
      const vector = new Array<number>(1024).fill(0)
      vector[0] = 1
      await store.store({
        table: 'vault_file_embeddings',
        recordId: uploaded.id,
        chunkIndex: -1,
        ownerId: user.id,
        model: 'fake-model',
        vector,
      })
      await store.store({
        table: 'vault_file_embeddings',
        recordId: uploaded.id,
        chunkIndex: 0,
        ownerId: user.id,
        model: 'fake-model',
        vector,
      })

      const understanding = await app.container.make(FileUnderstandingService)
      await understanding.setDeepFileSearch(actor, true)
      const theme = await app.container.make(ThemeService)
      assert.isTrue(await theme.isDeepFileSearchEnabled(user.id))

      const session = await authSessionFor(user)
      const response = await client
        .patch('/vault/deep-search')
        .withSession(session)
        .withCsrfToken()
        .redirects(0)
        .form({})
      response.assertStatus(302)

      assert.isFalse(await theme.isDeepFileSearchEnabled(user.id))
      const chunks = await VaultFileEmbedding.query()
        .where('fileId', uploaded.id)
        .where('chunkIndex', '>=', 0)
      assert.equal(chunks.length, 0)
      const summaries = await VaultFileEmbedding.query().where('fileId', uploaded.id)
      assert.equal(summaries.length, 1)
      assert.equal(summaries[0]?.chunkIndex, -1)

      const page = await client
        .get('/vault')
        .withSession(await authSessionFor(user))
        .withInertia()
      page.assertStatus(200)
      assert.isFalse(page.inertiaProps.deepFileSearch as boolean)
    } finally {
      releaseHold()
    }
  })
})
